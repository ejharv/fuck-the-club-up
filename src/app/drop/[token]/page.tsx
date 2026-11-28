import type { Metadata } from "next";
import Link from "next/link";
import { dropContext } from "@/lib/drop-context";
import { nightByToken } from "@/lib/nights";
import { cf } from "@/lib/env";
import { mediaUrl } from "@/lib/media-url";
import { requestOrigin } from "@/lib/origin";
import { formatDay } from "@/lib/format";
import { deviceIdFor, latestDraft, listAlbum, mePass, phaseOf } from "@/lib/nights";
import { parseVenueJson } from "@/lib/venues";
import { DropClient } from "./DropClient";
import { StoryBody } from "@/components/StoryBody";
import { PHOTO_RE, uploadShortId } from "@/lib/inline-media";
import { InAppNotice } from "@/components/InAppNotice";
import { fitDisplay } from "./fit";
import { postAttendeeKey, postShareKey } from "@/lib/post-share";
import { redirect } from "next/navigation";
import { HostWaitlistPrompt } from "@/components/HostWaitlistPrompt";
import { deviceOnWaitlist, waitlistCount as hostWaitlistCount, waitlistLine } from "@/lib/host-waitlist";

export const dynamic = "force-dynamic";
/** The group-chat preview: the party invite image plus the night's name. */
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const night = await nightByToken((await params).token);
  const title = night ? `You're invited: ${night.name}` : "You're invited";
  const description = "RSVP here. The same link takes the photos and everyone's side of the story after.";
  const origin = await requestOrigin();
  const ownCard = night?.og_key ? mediaUrl(night.og_key, (await cf()).MEDIA_PUBLIC_URL) : null;
  const image = ownCard ? (ownCard.startsWith("http") ? ownCard : `${origin}${ownCard}`) : `${origin}/og/party-invite.png`;
  return {
    title: { absolute: title },
    description,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
    openGraph: { title, description, images: [{ url: image, width: 1200, height: 630, alt: "You're invited" }], type: "website" },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

function Closed() {
  return (
    <section className="mx-auto max-w-2xl px-4 pt-16 sm:px-6">
      <h1 className="display text-[clamp(3rem,12vw,6rem)]">This link&apos;s closed.</h1>
      <p className="mt-6 text-lg text-dim">If you still have photos from the night, ask whoever sent it for a fresh one.</p>
    </section>
  );
}

const timeFmt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Detroit" });

export default async function DropPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Once the night has dropped, the party link is the way into the post: it sends people there
  // as attendees (album and all) and their browser remembers it, so they don't need this link again.
  const droppedNight = await nightByToken(token);
  if (droppedNight?.status === "dropped" && droppedNight.post_id) {
    const env = await cf();
    const device = await deviceIdFor(droppedNight.id);
    const allowedIn =
      !droppedNight.private_invite ||
      Boolean(device && (await env.DB.prepare("SELECT 1 FROM night_rsvps WHERE night_id = ? AND device_id = ? AND approved = 1").bind(droppedNight.id, device).first()));
    const post = allowedIn
      ? await env.DB.prepare("SELECT slug, share_epoch FROM posts WHERE id = ?").bind(droppedNight.post_id).first<{ slug: string; share_epoch: number }>()
      : null;
    if (post) redirect(`/posts/${post.slug}?a=${await postAttendeeKey(env.AUTH_SECRET, droppedNight.post_id, post.share_epoch)}`);
  }
  const ctx = await dropContext(token);
  if (!ctx) return <Closed />;
  const { env, night, device, verified, allowed } = ctx;
  const asking = Boolean(night.private_invite) && !allowed;
  const phase = phaseOf(night);
  const DB = env.DB;

  const hostNames = (
    await DB.prepare("SELECT display_name FROM night_hosts WHERE night_id = ? AND display_name IS NOT NULL AND display_name != '' ORDER BY created_at")
      .bind(night.id)
      .all<{ display_name: string }>()
  ).results.map((h) => h.display_name);
  const hostedBy = hostNames.length > 1 ? `${hostNames.slice(0, -1).join(", ")} & ${hostNames[hostNames.length - 1]}` : hostNames[0] ?? null;
  const [rsvps, mine, album, draft, accountCount, post] = await Promise.all([
    DB.prepare("SELECT device_id, nickname, answer, plus_ones, waitlisted, approved FROM night_rsvps WHERE night_id = ? ORDER BY created_at")
      .bind(night.id)
      .all<{ device_id: string; nickname: string; answer: string; plus_ones: number; waitlisted: number; approved: number }>(),
    device
      ? DB.prepare("SELECT nickname, body FROM night_accounts WHERE night_id = ? AND device_id = ?")
          .bind(night.id, device)
          .first<{ nickname: string; body: string }>()
      : null,
    night.album_open && allowed ? listAlbum(night.id) : Promise.resolve([]),
    latestDraft(night.id),
    DB.prepare("SELECT COUNT(*) AS n FROM night_accounts WHERE night_id = ?").bind(night.id).first<{ n: number }>(),
    night.post_id
      ? DB.prepare("SELECT id, slug, private, share_epoch FROM posts WHERE id = ?").bind(night.post_id).first<{ id: string; slug: string; private: number; share_epoch: number }>()
      : null,
  ]);

  let review: { approvals: number; approvedByMe: boolean; notes: Array<{ nickname: string | null; body: string }> } | null = null;
  if (draft) {
    const [ap, mineAp, notes] = await Promise.all([
      DB.prepare("SELECT COUNT(*) AS n FROM night_approvals WHERE night_id = ? AND version = ?").bind(night.id, draft.version).first<{ n: number }>(),
      device
        ? DB.prepare("SELECT 1 FROM night_approvals WHERE night_id = ? AND version = ? AND device_id = ?").bind(night.id, draft.version, device).first()
        : null,
      DB.prepare("SELECT nickname, body FROM night_notes WHERE night_id = ? AND version = ? ORDER BY created_at")
        .bind(night.id, draft.version)
        .all<{ nickname: string | null; body: string }>(),
    ]);
    review = { approvals: ap?.n ?? 0, approvedByMe: Boolean(mineAp), notes: notes.results };
  }

  const myRsvp = rsvps.results.find((r) => r.device_id === device) ?? null;
  const pickable = asking ? [] : night.album_open
    ? album
    : device
      ? (
          await DB.prepare("SELECT r2_key, kind, caption, decision FROM night_uploads WHERE night_id = ? AND device_id = ? AND uploaded = 1 ORDER BY created_at")
            .bind(night.id, device)
            .all<{ r2_key: string; kind: string; caption: string | null; decision: string }>()
        ).results
      : [];
  const storyPhotos = pickable
    .filter((u) => (u.kind === "photo" || u.kind === "video") && u.decision !== "toss")
    .map((u) => ({ marker: `photo:${uploadShortId(u.r2_key)}`, src: `/api/drop/${token}/file/${u.r2_key}`, kind: u.kind, caption: u.caption }));
  const songRows = await DB.prepare("SELECT id, device_id, title, artist, url FROM night_songs WHERE night_id = ? ORDER BY created_at")
    .bind(night.id)
    .all<{ id: string; device_id: string; title: string; artist: string | null; url: string | null }>();
  const placeRows = await DB.prepare("SELECT id, name, url, kind FROM night_places WHERE night_id = ? AND device_id = ? ORDER BY created_at")
    .bind(night.id, device ?? "")
    .all<{ id: string; name: string; url: string | null; kind: string }>();
  const places = {
    approved: parseVenueJson(night.venues),
    mine: placeRows.results,
  };
  const songs = songRows.results.map((s) => ({ id: s.id, title: s.title, artist: s.artist, mine: s.device_id === device }));
  const myEmail = device
    ? await DB.prepare("SELECT email_hint FROM night_emails WHERE night_id = ? AND device_id = ?").bind(night.id, device).first<{ email_hint: string }>()
    : null;
  // Once someone's in (RSVP'd or told their story), invite them onto the host waitlist.
  const joined = Boolean(verified && allowed && ((myRsvp && myRsvp.answer !== "cant") || mine));
  const hostPrompt = joined && !(await deviceOnWaitlist(DB, device)) ? waitlistLine(await hostWaitlistCount(DB)) : null;
  // The personal link alone (no calendar details) also exists for people still waiting on a private
  // night, so "Open in Safari" from an in-app browser keeps their request.
  const mePath = device && verified && (myRsvp || mine) ? `/drop/${token}/me/${await mePass(env.AUTH_SECRET, night.id, device)}` : null;
  let me: { path: string; ics: string; google: string } | null = null;
  if (device && verified && allowed && (myRsvp || mine)) {
    const pass = await mePass(env.AUTH_SECRET, night.id, device);
    const path = `/drop/${token}/me/${pass}`;
    const origin = await requestOrigin();
    const g = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const google = new URL("https://calendar.google.com/calendar/render");
    google.searchParams.set("action", "TEMPLATE");
    google.searchParams.set("text", night.name);
    google.searchParams.set("dates", `${g(night.opens_at)}/${g(night.closes_at)}`);
    google.searchParams.set("details", `Your personal party link (don't share it, it signs in as you):\n${origin}${path}`);
    if (night.location_text) google.searchParams.set("location", night.location_text);
    me = { path, ics: `${path}/calendar.ics`, google: google.toString() };
  }
  const inList = rsvps.results.filter((r) => r.approved);
  const going = inList.filter((r) => r.answer === "going" && !r.waitlisted).map((r) => r.nickname);
  const maybe = inList.filter((r) => r.answer === "maybe").map((r) => r.nickname);
  const headcount = inList.filter((r) => r.answer === "going" && !r.waitlisted).length;
  const waitlistCount = inList.filter((r) => r.answer === "going" && r.waitlisted).length;
  const spotsLeft = night.capacity === null ? null : Math.max(0, night.capacity - headcount);

  const lede = asking
    ? phase === "dropped"
      ? "The write-up is up, but this browser isn't on the list for this private night. Open your personal link (it's in your email and calendar invite), or ask a host to send it."
      : "This is a private night. Ask to come, and once a host lets you in you'll see the details, who's coming and everything else."
    : phase === "invite"
      ? "This is the party link. RSVP now; once the night starts, this same link takes the photos."
      : phase === "live"
        ? "It's on. Drop your photos and videos and tell your side. It all becomes one post."
        : phase === "after"
          ? "Photos and stories are in. Read the draft, leave notes, approve it when it's right."
          : "The night's been written up. Thanks for being there.";

  const client = (
      <DropClient
        token={token}
        phase={phase}
        verified={verified}
        siteKey={env.TURNSTILE_SITE_KEY}
        rsvp={myRsvp ? { nickname: myRsvp.nickname, answer: myRsvp.answer, waitlisted: Boolean(myRsvp.waitlisted), approved: Boolean(myRsvp.approved) } : null}
        allowed={allowed}
        privateInvite={Boolean(night.private_invite)}
        guestInfo={{ spotsLeft, waitlist: waitlistCount }}
        account={mine ?? null}
        me={me}
        emailHint={myEmail?.email_hint ?? null}
        nightName={night.name}
        songs={songs}
        storyPhotos={storyPhotos}
        places={places}
        accountCount={accountCount?.n ?? 0}
        album={album.map((u) => ({ key: u.r2_key, kind: u.kind, nickname: u.nickname, caption: u.caption, mine: Boolean(device) && u.device_id === device }))}
        draft={
          draft && phase !== "dropped"
            ? {
                version: draft.version,
                title: draft.title,
                dek: draft.dek,
                wristband: { night: draft.night_label, damage: draft.damage, rideHome: draft.ride_home },
                approvals: review!.approvals,
                approvedByMe: review!.approvedByMe,
                notes: review!.notes,
              }
            : null
        }
        draftBody={
          draft && phase !== "dropped" ? (
            <StoryBody
              body={draft.body}
              re={PHOTO_RE}
              items={Object.fromEntries(
                album.filter((u) => u.decision !== "toss").map((u) => [uploadShortId(u.r2_key), { src: `/api/drop/${token}/file/${u.r2_key}`, kind: u.kind, caption: u.caption }]),
              )}
            />
          ) : null
        }
      />
  );

  return (
    <article className="mx-auto max-w-3xl px-4 pt-8 sm:px-6 sm:pt-10">
      <InAppNotice phase={phase} meUrl={mePath} />
      <p className="mono text-pink">
        {phase === "invite" ? "You're invited" : phase === "live" ? "It's happening" : phase === "after" ? "The morning after" : "It dropped"}
      </p>
      <h1 className="display mt-3" style={fitDisplay(night.name, { maxVw: 11, maxRem: 6, boxPx: 720 })}>{night.name}</h1>
      {hostedBy && <p className="mono mt-3 text-maize">Hosted by {hostedBy}</p>}
      {night.invite_media_key && phase !== "dropped" && (
        <div className="mt-6 overflow-hidden rounded-md border border-line bg-black">
          {night.invite_media_kind === "video" ? (
            <video src={mediaUrl(night.invite_media_key, env.MEDIA_PUBLIC_URL)} autoPlay muted loop playsInline controls preload="metadata" className="max-h-[70vh] w-full" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={mediaUrl(night.invite_media_key, env.MEDIA_PUBLIC_URL)} alt="" className="max-h-[70vh] w-full object-contain" />
          )}
        </div>
      )}
      <p className="mt-4 text-lg leading-snug">{lede}</p>

      {(phase === "invite" || phase === "live") && !(verified && myRsvp) && (
        <section aria-labelledby="how-h" className="mt-6 rounded-md border border-line bg-night-2 p-4 sm:p-5">
          <h2 id="how-h" className="mono text-pink">How this works</h2>
          <ol className="mt-3 space-y-3">
            {(phase === "live"
              ? [
                  ...(verified ? [] : [["Tap the quick check below", "No sign-up, no app. Your phone remembers you for this night."]]),
                  ["Drop your photos and tell your side", "Straight from your camera roll. It all becomes one post."],
                ]
              : [
                  ["RSVP now", "Pick a name or nickname. No sign-up, no app."],
                  ["On the night, use this same link", "Drop your photos and videos and write your side of the story."],
                ]
            ).map(([t, d], i) => (
              <li key={t} className="flex gap-3">
                <span className="display grid h-8 w-8 shrink-0 place-items-center rounded-full bg-maize text-night">{i + 1}</span>
                <span>
                  <strong className="block leading-snug">{t}</strong>
                  <span className="mt-0.5 block text-sm leading-snug text-dim">{d}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {(phase === "invite" || (phase === "live" && (night.location_text || night.dress_code))) && !asking && (
        <dl className="mt-6 grid min-w-0 gap-3 rounded-md border-2 border-dashed border-maize p-4 sm:grid-cols-2 sm:gap-4 sm:p-5">
          {phase === "invite" && (
            <div>
              <dt className="mono text-maize">When</dt>
              <dd className="mt-0.5 text-lg leading-snug">{timeFmt(night.opens_at)}</dd>
            </div>
          )}
          {night.location_text && (
            <div>
              <dt className="mono text-maize">Where</dt>
              <dd className="mt-0.5 text-lg leading-snug break-words">{night.location_text}</dd>
            </div>
          )}
          {night.dress_code && (
            <div>
              <dt className="mono text-maize">Dress code</dt>
              <dd className="mt-0.5 text-lg leading-snug break-words">{night.dress_code}</dd>
            </div>
          )}
        </dl>
      )}

      {phase !== "invite" && (
        <p className="mt-3 text-pretty text-dim">
          {formatDay(night.night_of)}
          {phase === "live" && ` · open until ${timeFmt(night.closes_at)}`}
        </p>
      )}

      {phase === "dropped" && post && !(asking && post.private) && (
        <Link
          // A private post's link carries its share key, so this browser remembers it can read it.
          href={`/posts/${post.slug}${post.private && allowed ? `?k=${await postShareKey(env.AUTH_SECRET, post.id, post.share_epoch)}` : ""}`}
          className="mt-8 flex min-h-16 items-center justify-between gap-4 rounded-md border-2 border-dashed border-maize p-5 text-lg hover:bg-night-2"
        >
          <span className="min-w-0">The story is up.</span>
          <span className="shrink-0 font-bold text-maize underline underline-offset-4">Read it →</span>
        </Link>
      )}

      {client}

      {(phase === "invite" || phase === "live") && !asking && (
        <section className="mt-10 space-y-6">
          <div>
            <h2 className="mono text-maize">
              Who&apos;s coming{headcount ? ` (${headcount})` : ""}
              {spotsLeft !== null && <span className="text-dim"> · {spotsLeft ? `${spotsLeft} ${spotsLeft === 1 ? "spot" : "spots"} left` : `full${waitlistCount ? `, ${waitlistCount} waitlisted` : ""}`}</span>}
            </h2>
            <p className="mt-2 text-lg leading-snug break-words">
              {going.length ? going.join(", ") : "Nobody yet. Be the first."}
              {maybe.length ? <span className="text-dim"> (maybe: {maybe.join(", ")})</span> : null}
            </p>
          </div>
          {night.invite_details && (
            <div>
              <h2 className="mono text-maize">The plan</h2>
              <p className="mt-2 whitespace-pre-line break-words text-lg leading-snug">{night.invite_details}</p>
            </div>
          )}
          {night.invite_rules && (
            <div>
              <h2 className="mono text-maize">Party rules</h2>
              <ol className="mt-2 space-y-2 text-lg leading-snug">
                {night.invite_rules.split("\n").map((rule, i) => (
                  <li key={i} className="flex gap-3"><span className="display w-5 shrink-0 text-pink">{i + 1}</span><span className="min-w-0 break-words">{rule}</span></li>
                ))}
              </ol>
            </div>
          )}
          <a
            href={`/api/drop/${token}/calendar`}
            className="inline-flex min-h-12 w-full items-center justify-center rounded-full border border-ink px-5 py-3 font-bold hover:border-maize hover:text-maize sm:w-auto"
          >
            Add to calendar
          </a>
        </section>
      )}

      {/* After the invite details, so the promo never splits the guest list from the plan. */}
      {hostPrompt && <HostWaitlistPrompt token={token} nickname={myRsvp?.nickname ?? mine?.nickname ?? null} emailHint={myEmail?.email_hint ?? null} line={hostPrompt} />}
      {/* Room so the sticky upload bar never covers the last thing on the page. */}
      {verified && allowed && phase === "live" && <div aria-hidden className="h-24 sm:hidden" />}
    </article>
  );
}
