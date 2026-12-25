import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StoryBody } from "@/components/StoryBody";
import { PHOTO_RE, uploadShortId } from "@/lib/inline-media";
import { decryptText } from "@/lib/crypto";
import { mePass } from "@/lib/nights";
import { mediaUrl } from "@/lib/media-url";
import { cf } from "@/lib/env";
import { formatDay } from "@/lib/format";
import { getNight, latestDraft, parseVenues, phaseOf } from "@/lib/nights";
import { canManageNight, nightRole } from "@/lib/hosting";
import { signedInEmail } from "@/lib/session";
import { signOutAction } from "@/app/actions";
import { LIMITS } from "@/lib/synthesis";
import { EDIT_LIMITS } from "@/lib/edit-writer";
import type { EditPlan } from "@/lib/edit-plan";
import { NightAdmin } from "./NightAdmin";

export const dynamic = "force-dynamic";
export const metadata = { title: "Night", robots: { index: false }, referrer: "no-referrer" };

export default async function NightAdminPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ link?: string }>;
}) {
  const { id } = await params;
  if (!(await signedInEmail())) redirect(`/login?next=/nights/${id}`);
  const access = await nightRole(id);
  if (!access) {
    const email = await signedInEmail();
    return (
      <section className="mx-auto max-w-2xl px-4 pt-12 sm:px-6">
        <h1 className="display text-[clamp(2.5rem,10vw,4.5rem)]">Not your night (on this account)</h1>
        <p className="mt-4 text-lg leading-snug">
          You&apos;re signed in as <strong className="break-all">{email}</strong>, which isn&apos;t a host of this night. If a host added you with another Google account, sign out and back in with that one.
        </p>
        <form action={signOutAction} className="mt-6">
          <button className="inline-flex min-h-12 items-center rounded-full border border-ink px-6 font-bold hover:border-maize hover:text-maize">Sign out</button>
        </form>
      </section>
    );
  }
  const night = await getNight(id);
  if (!night) notFound();
  await searchParams;
  const tokenRow = await (await cf()).DB.prepare("SELECT token_enc FROM nights WHERE id = ?").bind(id).first<{ token_enc: string | null }>();
  const link = await decryptText((await cf()).AUTH_SECRET, tokenRow?.token_enc ?? null);
  const env = await cf();
  const DB = env.DB;

  const [uploads, accounts, rsvps, draft, post, hosts] = await Promise.all([
    DB.prepare(
      "SELECT r2_key, kind, nickname, decision, caption, is_cover, is_edit, size, EXISTS (SELECT 1 FROM media m WHERE m.r2_key = night_uploads.copied_key) AS in_post FROM night_uploads WHERE night_id = ? AND uploaded = 1 ORDER BY created_at",
    )
      .bind(id)
      .all<{ r2_key: string; kind: string; nickname: string | null; decision: string; caption: string | null; is_cover: number; is_edit: number; size: number; in_post: number }>(),
    DB.prepare("SELECT device_id, nickname, body, updated_at FROM night_accounts WHERE night_id = ? ORDER BY updated_at")
      .bind(id)
      .all<{ device_id: string; nickname: string; body: string; updated_at: string }>(),
    DB.prepare("SELECT device_id, nickname, answer, plus_ones, waitlisted, approved FROM night_rsvps WHERE night_id = ? ORDER BY created_at")
      .bind(id)
      .all<{ device_id: string; nickname: string; answer: string; plus_ones: number; waitlisted: number; approved: number }>(),
    latestDraft(id),
    night.post_id ? DB.prepare("SELECT slug FROM posts WHERE id = ?").bind(night.post_id).first<{ slug: string }>() : null,
    DB.prepare("SELECT email, display_name FROM night_hosts WHERE night_id = ? ORDER BY created_at").bind(id).all<{ email: string; display_name: string | null }>(),
  ]);
  const guestPlaces = await DB.prepare("SELECT id, name, url, kind FROM night_places WHERE night_id = ? ORDER BY created_at")
    .bind(id)
    .all<{ id: string; name: string; url: string | null; kind: string }>();
  const guestSongs = await DB.prepare("SELECT id, title, artist, NULL AS url FROM night_songs WHERE night_id = ? ORDER BY created_at")
    .bind(id)
    .all<{ id: string; title: string; artist: string | null; url: string | null }>();

  const edit = await DB.prepare("SELECT plan FROM night_edits WHERE night_id = ? ORDER BY version DESC LIMIT 1").bind(id).first<{ plan: string }>();

  let review = { approvals: 0, notes: [] as Array<{ nickname: string | null; body: string }> };
  if (draft) {
    const [ap, notes] = await Promise.all([
      DB.prepare(
        "SELECT COUNT(*) AS n FROM night_approvals a JOIN night_accounts c ON c.night_id = a.night_id AND c.device_id = a.device_id WHERE a.night_id = ? AND a.version = ?",
      )
        .bind(id, draft.version)
        .first<{ n: number }>(),
      DB.prepare("SELECT nickname, body FROM night_notes WHERE night_id = ? AND version = ? ORDER BY created_at")
        .bind(id, draft.version)
        .all<{ nickname: string | null; body: string }>(),
    ]);
    review = { approvals: ap?.n ?? 0, notes: notes.results };
  }

  const phase = phaseOf(night);
  return (
    <section className="mx-auto max-w-5xl px-4 pt-12 sm:px-6">
      <p className="mono -mt-3 text-pink">
        <Link href="/nights" className="-ml-2 inline-flex min-h-11 items-center pl-2 pr-1 underline-offset-4 hover:text-ink hover:underline">← Nights</Link> / {formatDay(night.night_of)}
      </p>
      <h1 className="display mt-1 text-[clamp(2.5rem,8vw,5rem)]">{night.name}</h1>
      {post && (
        <p className="mt-4 rounded-md border-2 border-dashed border-maize p-4">
          Dropped.{" "}
          <Link href={`/posts/${post.slug}`} className="font-bold text-maize underline underline-offset-4">See the post</Link>
          {" "}(crew who hosted can edit it there).
        </p>
      )}
      <NightAdmin
        night={{
          id: night.id,
          status: night.status,
          phase,
          opensAt: night.opens_at,
          closesAt: night.closes_at,
          albumOpen: Boolean(night.album_open),
          dropAt: night.drop_at,
          generations: night.generations,
          maxGenerations: LIMITS.generationsPerNight,
          hasPost: Boolean(night.post_id),
        }}
        invite={{
          name: night.name,
          opensAt: night.opens_at,
          closesAt: night.closes_at,
          location: night.location_text ?? "",
          dressCode: night.dress_code ?? "",
          details: night.invite_details ?? "",
          rules: night.invite_rules ?? "",
          mediaUrl: night.invite_media_key ? mediaUrl(night.invite_media_key, env.MEDIA_PUBLIC_URL) : null,
          mediaKind: night.invite_media_kind,
          ogSig: night.og_sig,
        }}
        freshLink={link ?? null}
        uploads={uploads.results.map((u) => ({ ...u, src: `/api/nights/${id}/file/${u.r2_key}` }))}
        accounts={accounts.results}
        rsvps={await Promise.all(
          rsvps.results.map(async (r) => ({ ...r, mePath: link ? `/drop/${link}/me/${await mePass(env.AUTH_SECRET, night.id, r.device_id)}` : null })),
        )}
        guestLimits={{ capacity: night.capacity }}
        privacy={{ privateInvite: Boolean(night.private_invite), privatePost: Boolean(night.private_post), dropped: Boolean(night.post_id) }}
        isAdmin={await canManageNight(night, access.email, access.role)}
        hosts={hosts.results.map((h) => ({ email: h.email, name: h.display_name ?? "" }))}
        me={access.email}
        guestSongs={guestSongs.results}
        guestPlaces={guestPlaces.results}
        draft={draft}
        draftBody={
          draft ? (
            <StoryBody
              body={draft.body}
              re={PHOTO_RE}
              items={Object.fromEntries(
                uploads.results.map((u) => [
                  uploadShortId(u.r2_key),
                  { src: `/api/nights/${id}/file/${u.r2_key}`, kind: u.kind, caption: u.caption, credit: u.decision === "toss" ? "tossed: won't be in the post" : u.decision === "keep" ? null : "not kept yet" },
                ]),
              )}
            />
          ) : null
        }
        review={review}
        venues={parseVenues(night.venues)}
        edit={{ plan: edit ? (JSON.parse(edit.plan) as EditPlan) : null, used: night.edit_generations, max: EDIT_LIMITS.perNight }}
      />
    </section>
  );
}
