import "server-only";
import { cf } from "./env";
import { isBackdated } from "./format";
import type { MediaKind } from "./media-rules";

export type Role = "admin" | "crew";
export type Member = { email: string; name: string | null; image: string | null; role: Role; created_at: string };

export type PostRow = {
  id: string;
  slug: string;
  title: string;
  dek: string | null;
  section: string;
  night: string | null;
  night_of: string | null;
  damage: string | null;
  ride_home: string | null;
  body: string;
  cover_key: string | null;
  placeholder: number;
  private?: number;
  share_epoch?: number;
  author_email: string;
  author_name: string | null;
  published_at: string;
};

export type MediaRow = {
  id: string;
  kind: MediaKind;
  r2_key: string | null;
  url: string | null;
  content_type: string | null;
  caption: string | null;
};

export async function getMember(email: string | null | undefined): Promise<Member | null> {
  if (!email) return null;
  const { DB } = await cf();
  return DB.prepare("SELECT email, name, image, role, created_at FROM members WHERE email = ?")
    .bind(email.toLowerCase())
    .first<Member>();
}

export async function listMembers(): Promise<Member[]> {
  const { DB } = await cf();
  const { results } = await DB.prepare(
    "SELECT email, name, image, role, created_at FROM members ORDER BY role, created_at",
  ).all<Member>();
  return results;
}

const LIST_COLUMNS = `id, slug, title, dek, section, night, night_of, damage, ride_home, '' AS body, cover_key,
  placeholder, author_email, author_name, published_at`;

/** A backdated post sits where the night happened, not where it was posted. */
const FEED_ORDER = "ORDER BY COALESCE(night_of, substr(published_at, 1, 10)) DESC, published_at DESC";

/** Who's looking, for listings that may include private write-ups they're allowed to read. */
export type Viewer = { isMember: boolean; device: string | null; shareKeys?: string[] };

/** Same rule as canReadPrivatePost, as SQL over `posts p`. Binds: isMember (0/1), device. */
const CAN_READ_PRIVATE = `(?1 = 1 OR EXISTS (SELECT 1 FROM nights n WHERE n.post_id = p.id AND (
        EXISTS (SELECT 1 FROM night_rsvps r WHERE r.night_id = n.id AND r.device_id = ?2 AND r.approved = 1)
     OR EXISTS (SELECT 1 FROM night_accounts a WHERE a.night_id = n.id AND a.device_id = ?2)
     OR EXISTS (SELECT 1 FROM night_uploads u WHERE u.night_id = n.id AND u.device_id = ?2))))`;

/**
 * Newest night first, optionally limited to one section. Public posts only, unless a viewer
 * is given: then private write-ups they can read (crew, people from that night) are included.
 */
export async function listPosts({ section, limit = 60, viewer }: { section?: string; limit?: number; viewer?: Viewer } = {}): Promise<PostRow[]> {
  const { DB, AUTH_SECRET } = await cf();
  // Private posts this browser opened through a share link.
  let shared: string[] = [];
  if (viewer?.shareKeys?.length) {
    const { postAttendeeKey, postShareKey } = await import("./post-share");
    const { results: priv } = await DB.prepare("SELECT id, share_epoch FROM posts WHERE private = 1").all<{ id: string; share_epoch: number }>();
    const keys = new Set(viewer.shareKeys);
    for (const { id, share_epoch } of priv)
      if (keys.has(await postShareKey(AUTH_SECRET, id, share_epoch)) || keys.has(await postAttendeeKey(AUTH_SECRET, id, share_epoch))) shared.push(id);
    shared = shared.filter((id) => /^[0-9a-f-]{36}$/.test(id));
  }
  const sharedSql = shared.length ? ` OR p.id IN (${shared.map((id) => `'${id}'`).join(",")})` : "";
  const visible = viewer ? `(p.private = 0 OR ${CAN_READ_PRIVATE}${sharedSql})` : "p.private = 0";
  const where = section ? `${visible} AND p.section = ?3` : visible;
  const cols = LIST_COLUMNS.split(",").map((c) => c.trim()).map((c) => (c.startsWith("''") ? c : `p.${c}`)).join(", ");
  const { results } = await DB.prepare(`SELECT ${cols}, p.private FROM posts p WHERE ${where} ${FEED_ORDER.replace(/(night_of|published_at)/g, "p.$1")} LIMIT ?4`)
    .bind(viewer?.isMember ? 1 : 0, viewer?.device ?? "", section ?? "", limit)
    .all<PostRow>();
  return results;
}

export async function getPost(slug: string): Promise<{ post: PostRow; media: MediaRow[] } | null> {
  const { DB } = await cf();
  const post = await DB.prepare("SELECT * FROM posts WHERE slug = ?").bind(slug).first<PostRow>();
  if (!post) return null;
  const { results } = await DB.prepare(
    "SELECT id, kind, r2_key, url, content_type, caption FROM media WHERE post_id = ? ORDER BY position",
  )
    .bind(post.id)
    .all<MediaRow>();
  return { post, media: results };
}

/** Recently posted, regardless of which night they're about. */
export async function listNewThisWeek(limit = 6): Promise<PostRow[]> {
  const { DB } = await cf();
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const { results } = await DB.prepare(
    `SELECT ${LIST_COLUMNS} FROM posts WHERE private = 0 AND published_at >= ? AND night_of IS NOT NULL
     ORDER BY published_at DESC LIMIT 60`,
  )
    .bind(since)
    .all<PostRow>();
  // Backdated by the Detroit calendar, not UTC: a post up at 9pm on the night itself isn't "from a while back".
  return results.filter((p) => isBackdated(p.night_of, p.published_at)).slice(0, limit);
}

/**
 * A private write-up can be read by crew members, and by people from that
 * night: a device with an approved RSVP, a story or an upload on it.
 */
export async function canReadPrivatePost(postId: string, isMember: boolean, siteDevice: string | null): Promise<boolean> {
  if (isMember) return true;
  const { DB } = await cf();
  // This browser may be a different guest on that night than site-wide (per-night device cookie).
  const night = await DB.prepare("SELECT id FROM nights WHERE post_id = ?").bind(postId).first<{ id: string }>();
  const { deviceIdFor } = await import("./nights");
  const devices = [...new Set([siteDevice, night ? await deviceIdFor(night.id) : null].filter((d): d is string => Boolean(d)))];
  for (const device of devices) if (await readerRow(DB, postId, device)) return true;
  return false;
}

async function readerRow(DB: D1Database, postId: string, device: string) {
  const row = await DB.prepare(
    `SELECT 1 FROM nights n WHERE n.post_id = ?1 AND (
        EXISTS (SELECT 1 FROM night_rsvps r WHERE r.night_id = n.id AND r.device_id = ?2 AND r.approved = 1)
     OR EXISTS (SELECT 1 FROM night_accounts a WHERE a.night_id = n.id AND a.device_id = ?2)
     OR EXISTS (SELECT 1 FROM night_uploads u WHERE u.night_id = n.id AND u.device_id = ?2))
     LIMIT 1`,
  )
    .bind(postId, device)
    .first();
  return Boolean(row);
}
