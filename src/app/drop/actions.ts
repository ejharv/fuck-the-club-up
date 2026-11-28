"use server";

import { revalidatePath } from "next/cache";
import { dropContext, requireHuman, requireVerified } from "@/lib/drop-context";
import { clean } from "@/lib/post-fields";
import { promoteWaitlist, rsvpStatement } from "@/lib/guests";
import { isReviewable, latestDraft, phaseOf, nameTaken } from "@/lib/nights";
import { LIMITS } from "@/lib/synthesis";
import { songsFromLines } from "@/lib/tracks";
import { cleanVenueUrl, placeKey } from "@/lib/venues";
import { MAX_EMAILS_PER_NIGHT, cleanEmail, emailHash, emailHint, sealEmail, sendGuestEmail } from "@/lib/email";
import { rateLimited } from "@/lib/nights";

/** Optional: email me my link + reminders. One address per phone per night; the address is never shown to anyone. */
export async function setGuestEmail(token: string, emailRaw: string): Promise<DropResult | { ok: true; hint: string }> {
  const ctx = await ctxFor(token);
  if ("error" in ctx) return ctx;
  if (!isReviewable(ctx.night)) return { error: "This night already dropped." };
  const email = cleanEmail(emailRaw);
  if (!email) return { error: "That email doesn't look right." };
  if (await rateLimited(ctx.env, `email:${await ctx.ipHash()}`)) return { error: "Slow down a sec and try again." };
  const DB = ctx.env.DB;
  const hash = await emailHash(ctx.env.AUTH_SECRET, email);
  const [mine, taken, count] = await Promise.all([
    DB.prepare("SELECT email_hash, changes FROM night_emails WHERE night_id = ? AND device_id = ?").bind(ctx.night.id, ctx.device).first<{ email_hash: string; changes: number }>(),
    DB.prepare("SELECT device_id FROM night_emails WHERE night_id = ? AND email_hash = ?").bind(ctx.night.id, hash).first<{ device_id: string }>(),
    DB.prepare("SELECT COUNT(*) AS n FROM night_emails WHERE night_id = ?").bind(ctx.night.id).first<{ n: number }>(),
  ]);
  const hint = emailHint(email);
  if (mine?.email_hash === hash) return { ok: true, hint };
  if (taken && taken.device_id !== ctx.device) return { error: "That email is already set up for this night on another phone. Use the link in that email." };
  if (mine && mine.changes >= 3) return { error: "You've changed your email a few times already. Ask the host if you need help." };
  if (!mine && (count?.n ?? 0) >= MAX_EMAILS_PER_NIGHT) return { error: "Email reminders are full for this night." };
  const sealed = await sealEmail(ctx.env.AUTH_SECRET, email);
  const now = new Date().toISOString();
  await DB.prepare(
    `INSERT INTO night_emails (night_id, device_id, email_enc, email_hash, email_hint, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (night_id, device_id) DO UPDATE SET email_enc = excluded.email_enc, email_hash = excluded.email_hash,
       email_hint = excluded.email_hint, changes = changes + 1, sent_confirm = NULL`,
  )
    .bind(ctx.night.id, ctx.device, sealed, hash, hint, now)
    .run();
  const tokenRow = await DB.prepare("SELECT token_enc FROM nights WHERE id = ?").bind(ctx.night.id).first<{ token_enc: string | null }>();
  const sent = await sendGuestEmail(ctx.env, "confirm", { email_enc: sealed, device_id: ctx.device }, { ...ctx.night, token_enc: tokenRow?.token_enc ?? null }).catch(() => false);
  if (sent) await DB.prepare("UPDATE night_emails SET sent_confirm = ? WHERE night_id = ? AND device_id = ?").bind(now, ctx.night.id, ctx.device).run();
  revalidatePath(`/drop/${token}`);
  return { ok: true, hint };
}

export async function removeGuestEmail(token: string): Promise<DropResult> {
  const ctx = await ctxFor(token);
  if ("error" in ctx) return ctx;
  await ctx.env.DB.prepare("DELETE FROM night_emails WHERE night_id = ? AND device_id = ?").bind(ctx.night.id, ctx.device).run();
  revalidatePath(`/drop/${token}`);
  return { ok: true };
}

const PLACES_PER_GUEST = 5;
const PLACES_PER_NIGHT = 30;
const LINKISH = /https?:|www\.|\.(com|net|org|io|co|ly|gg|me|app|link)\b/i;

/** Guests suggest a place (name, optional website, party/eat). A host approves it before it goes anywhere. */
export async function addGuestPlace(token: string, nameRaw: string, urlRaw: string, kindRaw: string): Promise<DropResult> {
  const ctx = await ctxFor(token);
  if ("error" in ctx) return ctx;
  if (!isReviewable(ctx.night)) return { error: "This night already dropped." };
  const name = clean(nameRaw, 60);
  if (!name) return { error: "What's the place called?" };
  if (LINKISH.test(name)) return { error: "Put the website in the website box, not the name." };
  const url = cleanVenueUrl(urlRaw);
  if (url && typeof url === "object") return url;
  const kind = kindRaw === "eat" ? "eat" : "party";
  const used = await ctx.env.DB.prepare(
    "SELECT SUM(CASE WHEN device_id = ? THEN 1 ELSE 0 END) AS mine, COUNT(*) AS total FROM night_places WHERE night_id = ?",
  )
    .bind(ctx.device, ctx.night.id)
    .first<{ mine: number | null; total: number }>();
  if ((used?.mine ?? 0) >= PLACES_PER_GUEST) return { error: `That's your ${PLACES_PER_GUEST} places for this night.` };
  if ((used?.total ?? 0) >= PLACES_PER_NIGHT) return { error: "The hosts have plenty of places to look at already." };
  const dup = await ctx.env.DB.prepare("SELECT name, url FROM night_places WHERE night_id = ?").bind(ctx.night.id).all<{ name: string; url: string | null }>();
  if (dup.results.some((p) => placeKey(p.name, p.url) === placeKey(name, url))) return { error: "Someone already added that place." };
  await ctx.env.DB.prepare("INSERT INTO night_places (id, night_id, device_id, name, url, kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), ctx.night.id, ctx.device, name, url, kind, new Date().toISOString())
    .run();
  revalidatePath(`/drop/${token}`);
  return { ok: true };
}

/** A guest captions one of their own uploads. Plain text only; hosts can still edit it. */
export async function setUploadCaption(token: string, key: string, captionRaw: string): Promise<DropResult> {
  const ctx = await ctxFor(token);
  if ("error" in ctx) return ctx;
  if (!isReviewable(ctx.night)) return { error: "This night already dropped." };
  const caption = clean(captionRaw, 200);
  if (caption && LINKISH.test(caption)) return { error: "No links in captions." };
  const res = await ctx.env.DB.prepare("UPDATE night_uploads SET caption = ? WHERE r2_key = ? AND night_id = ? AND device_id = ? AND uploaded = 1")
    .bind(caption || null, String(key), ctx.night.id, ctx.device)
    .run();
  if (!res.meta.changes) return { error: "You can only caption your own photos and videos." };
  revalidatePath(`/drop/${token}`);
  return { ok: true };
}

export async function removeGuestPlace(token: string, id: string): Promise<DropResult> {
  const ctx = await ctxFor(token);
  if ("error" in ctx) return ctx;
  await ctx.env.DB.prepare("DELETE FROM night_places WHERE id = ? AND night_id = ? AND device_id = ?").bind(String(id), ctx.night.id, ctx.device).run();
  revalidatePath(`/drop/${token}`);
  return { ok: true };
}

const SONGS_PER_GUEST = 10;
const SONGS_PER_NIGHT = 50;

/** Guests add songs by name only ("Artist - Title"). No guest-supplied links: the site builds the Spotify/SoundCloud links itself. */
export async function addGuestSongs(token: string, text: string): Promise<DropResult> {
  const ctx = await ctxFor(token);
  if ("error" in ctx) return ctx;
  if (!isReviewable(ctx.night)) return { error: "This night already dropped." };
  const raw = String(text ?? "").slice(0, 600);
  if (/https?:|www\.|\.(com|net|org|io|co|ly|gg|me|app|link)\b/i.test(raw)) {
    return { error: "No links here. Just type the song, like: The Killers - Mr. Brightside" };
  }
  const songs = songsFromLines(raw).slice(0, 5);
  if (!songs.length) return { error: "Type the song, like: The Killers - Mr. Brightside" };
  const used = await ctx.env.DB.prepare(
    "SELECT SUM(CASE WHEN device_id = ? THEN 1 ELSE 0 END) AS mine, COUNT(*) AS total FROM night_songs WHERE night_id = ?",
  )
    .bind(ctx.device, ctx.night.id)
    .first<{ mine: number | null; total: number }>();
  const room = Math.min(SONGS_PER_GUEST - (used?.mine ?? 0), SONGS_PER_NIGHT - (used?.total ?? 0));
  if (room <= 0) return { error: (used?.mine ?? 0) >= SONGS_PER_GUEST ? `That's your ${SONGS_PER_GUEST} songs for this night.` : "The playlist for this night is full." };
  const picked = songs.slice(0, room);
  const named = picked;
  const now = new Date().toISOString();
  await ctx.env.DB.batch(
    named.map((s) =>
      ctx.env.DB.prepare("INSERT INTO night_songs (id, night_id, device_id, title, artist, url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
        crypto.randomUUID(), ctx.night.id, ctx.device, s.title, s.artist, null, now,
      ),
    ),
  );
  revalidatePath(`/drop/${token}`);
  return { ok: true };
}

/** A song picked from search results. Same checks as typed songs: names only, never links. */
export async function addGuestSongPick(token: string, title: string, artist: string): Promise<DropResult> {
  const t = String(title ?? "").replace(/\s+[-–—]\s+/g, " ").trim();
  const a = String(artist ?? "").trim();
  if (!t || !a) return { error: "Pick a song." };
  return addGuestSongs(token, `${a} - ${t}`);
}

export async function removeGuestSong(token: string, id: string): Promise<DropResult> {
  const ctx = await ctxFor(token);
  if ("error" in ctx) return ctx;
  await ctx.env.DB.prepare("DELETE FROM night_songs WHERE id = ? AND night_id = ? AND device_id = ?").bind(String(id), ctx.night.id, ctx.device).run();
  revalidatePath(`/drop/${token}`);
  return { ok: true };
}

export type DropResult = { error: string } | { ok: true; waitlisted?: boolean; pending?: boolean; late?: boolean } | undefined;

async function ctxFor(token: string) {
  const ctx = await dropContext(String(token));
  if (!ctx) return { error: "This link's closed." } as const;
  if (!requireHuman(ctx)) return { error: "Confirm you're a person first." } as const;
  if (!requireVerified(ctx)) return { error: "This is a private night. Ask to come first, and you're in once a host says yes." } as const;
  return ctx;
}

/** RSVPs and requests: a person, not yet necessarily approved. */
async function ctxForRequest(token: string) {
  const ctx = await dropContext(String(token));
  if (!ctx) return { error: "This link's closed." } as const;
  if (!requireHuman(ctx)) return { error: "Confirm you're a person first." } as const;
  return ctx;
}

const nick = (v: unknown) => clean(v, 40);

export async function rsvp(token: string, nickname: string, answer: string): Promise<DropResult> {
  const ctx = await ctxForRequest(token);
  if ("error" in ctx) return ctx;
  const phase = phaseOf(ctx.night);
  // On a private night, people not let in yet can ask any time before the drop.
  const asking = Boolean(ctx.night.private_invite) && !ctx.allowed;
  if (asking ? phase === "dropped" : phase !== "invite" && phase !== "live") return { error: "RSVPs are closed for this one." };
  if (asking && (await rateLimited(ctx.env, `request:${await ctx.ipHash()}`))) return { error: "Slow down a sec and try again." };
  const name = nick(nickname);
  if (!name) return { error: "Add your name or a nickname so the host knows who's coming." };
  if (!["going", "maybe", "cant"].includes(answer)) return { error: "Pick going, maybe or can't." };
  if (await nameTaken(ctx.env.DB, ctx.night.id, ctx.device, name)) {
    return { error: `Someone already RSVPed as "${name}". Add an initial or pick another nickname. If that's you (say you RSVPed in Snapchat), ask the host to send you your link.` };
  }
  await rsvpStatement(ctx.env.DB, ctx.night.id, ctx.device, name, answer, 0, ctx.night.private_invite ? 0 : 1).run();
  await promoteWaitlist(ctx.env.DB, ctx.night.id);
  const mine = await ctx.env.DB.prepare("SELECT waitlisted, approved FROM night_rsvps WHERE night_id = ? AND device_id = ?")
    .bind(ctx.night.id, ctx.device)
    .first<{ waitlisted: number; approved: number }>();
  revalidatePath(`/drop/${token}`);
  if (mine && !mine.approved) return { ok: true, pending: true };
  return { ok: true, waitlisted: Boolean(mine?.waitlisted) };
}

export async function saveAccount(token: string, nickname: string, body: string): Promise<DropResult> {
  const ctx = await ctxFor(token);
  if ("error" in ctx) return ctx;
  const phase = phaseOf(ctx.night);
  if (phase === "invite") return { error: "Stories open when the party starts." };
  if (!isReviewable(ctx.night)) return { error: "This night already dropped." };
  const name = nick(nickname);
  if (typeof body === "string" && body.trim().length > LIMITS.accountChars) {
    return { error: `That's over ${LIMITS.accountChars.toLocaleString("en-US")} characters. Trim it a bit and it'll save.` };
  }
  const text = clean(body, LIMITS.accountChars);
  if (!name) return { error: "Pick a nickname. It's the only name that shows up." };
  if (!text || text.length < 20) return { error: "Give us a little more than that. What actually happened?" };
  if (await nameTaken(ctx.env.DB, ctx.night.id, ctx.device, name)) {
    return { error: `"${name}" is already taken on this night. Pick another nickname. If that's you, ask the host to send you your link.` };
  }
  await ctx.env.DB.prepare(
    `INSERT INTO night_accounts (night_id, device_id, nickname, body, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (night_id, device_id) DO UPDATE SET nickname = excluded.nickname, body = excluded.body, updated_at = excluded.updated_at`,
  )
    .bind(ctx.night.id, ctx.device, name, text, new Date().toISOString())
    .run();
  revalidatePath(`/drop/${token}`);
  // The draft's already written: say so, so nobody thinks their story is in it when it isn't.
  const draft = await ctx.env.DB.prepare("SELECT 1 FROM night_drafts WHERE night_id = ? LIMIT 1").bind(ctx.night.id).first();
  return { ok: true, late: Boolean(draft) };
}

export async function addNote(token: string, version: number, nickname: string, body: string): Promise<DropResult> {
  const ctx = await ctxFor(token);
  if ("error" in ctx) return ctx;
  if (!isReviewable(ctx.night)) return { error: "This night already dropped." };
  const draft = await latestDraft(ctx.night.id);
  if (!draft || draft.version !== Number(version)) return { error: "There's a newer draft. Reload to see it." };
  const text = clean(body, LIMITS.noteChars);
  if (!text) return { error: "Write the note first." };
  const count = await ctx.env.DB.prepare("SELECT COUNT(*) AS n FROM night_notes WHERE night_id = ? AND version = ? AND device_id = ?")
    .bind(ctx.night.id, draft.version, ctx.device)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= 8) return { error: "That's plenty of notes on this draft. Wait for the next one." };
  await ctx.env.DB.prepare(
    "INSERT INTO night_notes (id, night_id, version, device_id, nickname, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), ctx.night.id, draft.version, ctx.device, nick(nickname) ?? "Someone", text, new Date().toISOString())
    .run();
  revalidatePath(`/drop/${token}`);
  return { ok: true };
}

export async function setApproval(token: string, version: number, approve: boolean): Promise<DropResult> {
  const ctx = await ctxFor(token);
  if ("error" in ctx) return ctx;
  if (!isReviewable(ctx.night)) return { error: "This night already dropped." };
  const draft = await latestDraft(ctx.night.id);
  if (!draft || draft.version !== Number(version)) return { error: "There's a newer draft. Reload to see it." };
  const wrote = await ctx.env.DB.prepare("SELECT 1 FROM night_accounts WHERE night_id = ? AND device_id = ?")
    .bind(ctx.night.id, ctx.device)
    .first();
  if (!wrote) return { error: "Only people who wrote their side of the story approve the draft." };
  await ctx.env.DB.prepare(
    approve
      ? "INSERT OR IGNORE INTO night_approvals (night_id, version, device_id, created_at) VALUES (?, ?, ?, ?)"
      : "DELETE FROM night_approvals WHERE night_id = ? AND version = ? AND device_id = ? AND ? IS NOT NULL",
  )
    .bind(ctx.night.id, draft.version, ctx.device, new Date().toISOString())
    .run();
  revalidatePath(`/drop/${token}`);
  return { ok: true };
}
