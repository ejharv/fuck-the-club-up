import { NextResponse } from "next/server";
import { GUEST_MAX_BYTES } from "@/lib/drop";
import { publishEditFile } from "@/lib/edit-post";
import { cf } from "@/lib/env";
import { nightRole } from "@/lib/hosting";
import { ALLOWED_TYPES } from "@/lib/media-rules";
import { getNight } from "@/lib/nights";
import { canPresign, localUploadsEnabled, presignPut } from "@/lib/r2-presign";

const bad = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Signed upload for a finished edit, into the private album. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  if (!(await nightRole(id))) return bad("Only admins and this night's hosts can do that.", 403);
  const env = await cf();
  if (!(await getNight(id))) return bad("That night doesn't exist.", 404);
  const body = (await req.json().catch(() => null)) as { contentType?: unknown; size?: unknown; title?: unknown } | null;
  const contentType = typeof body?.contentType === "string" ? body.contentType.toLowerCase() : "";
  const size = typeof body?.size === "number" ? body.size : NaN;
  const type = ALLOWED_TYPES[contentType];
  if (type?.kind !== "video") return bad("That isn't a video this site can store.", 415);
  if (!Number.isInteger(size) || size <= 0 || size > GUEST_MAX_BYTES.video) return bad("That video is too big to save.", 413);
  if (!canPresign(env) && !localUploadsEnabled(env)) return bad("Uploads aren't set up yet.", 503);

  const title = typeof body?.title === "string" ? body.title.trim().slice(0, 80) : "";
  const key = `nights/${id}/${crypto.randomUUID()}.${type.ext}`;
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO night_uploads (r2_key, night_id, kind, content_type, size, nickname, device_id, consented_at, caption, is_edit, created_at)
     VALUES (?, ?, 'video', ?, ?, 'The edit', 'edit', ?, ?, 1, ?)`,
  )
    .bind(key, id, contentType, size, now, title || null, now)
    .run();
  const uploadUrl = canPresign(env) ? await presignPut(env, key, contentType, size, env.INBOX_BUCKET_NAME) : `/api/nights/${id}/edit/video/local/${key}`;
  return NextResponse.json({ key, uploadUrl, headers: { "Content-Type": contentType } }, { headers: { "cache-control": "no-store" } });
}

/** After the upload: check it arrived, put it in the album and retire the edit it replaces. */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  if (!(await nightRole(id))) return bad("Only admins and this night's hosts can do that.", 403);
  const env = await cf();
  const night = await getNight(id);
  if (!night) return bad("That night doesn't exist.", 404);
  if (night.status === "dropping") return bad("This night is dropping right now. Try again in a minute.", 409);
  const body = (await req.json().catch(() => null)) as { key?: unknown } | null;
  const key = typeof body?.key === "string" ? body.key : "";
  const row = await env.DB.prepare("SELECT content_type, uploaded FROM night_uploads WHERE r2_key = ? AND night_id = ? AND is_edit = 1")
    .bind(key, id)
    .first<{ content_type: string; uploaded: number }>();
  if (!row) return bad("Unknown upload.", 404);
  if (row.uploaded) return NextResponse.json({ ok: true }); // a retry of one that already worked
  const head = await env.INBOX.head(key);
  if (!head || head.httpMetadata?.contentType?.toLowerCase() !== row.content_type || head.size > GUEST_MAX_BYTES.video) {
    if (head) await env.INBOX.delete(key);
    await env.DB.prepare("DELETE FROM night_uploads WHERE r2_key = ?").bind(key).run();
    return bad("That upload didn't come through right. Try it again.", 422);
  }

  // One edit per night. The new one keeps the old one's keep/toss choice, and its place in the post.
  const { results: old } = await env.DB.prepare(
    "SELECT r2_key, decision, copied_key FROM night_uploads WHERE night_id = ? AND is_edit = 1 AND uploaded = 1 ORDER BY created_at DESC",
  )
    .bind(id)
    .all<{ r2_key: string; decision: string; copied_key: string | null }>();
  const oldCopy = night.post_id ? (old.find((o) => o.copied_key)?.copied_key ?? null) : null;
  const inPost = oldCopy ? await env.DB.prepare("SELECT id FROM media WHERE post_id = ? AND r2_key = ?").bind(night.post_id, oldCopy).first<{ id: string }>() : null;
  const copy = inPost ? await publishEditFile(env, key, row.content_type) : null;
  await env.DB.batch([
    env.DB.prepare("UPDATE night_uploads SET uploaded = 1, size = ?, decision = ?, copied_key = ? WHERE r2_key = ?").bind(head.size, old[0]?.decision ?? "pending", copy, key),
    ...(inPost && copy
      ? [env.DB.prepare("UPDATE media SET r2_key = ?, content_type = ?, caption = (SELECT caption FROM night_uploads WHERE r2_key = ?) WHERE id = ?").bind(copy, row.content_type, key, inPost.id)]
      : []),
    ...old.map((o) => env.DB.prepare("DELETE FROM night_uploads WHERE r2_key = ?").bind(o.r2_key)),
  ]);
  if (old.length) await env.INBOX.delete(old.map((o) => o.r2_key));
  if (copy && oldCopy) await env.MEDIA.delete(oldCopy);
  return NextResponse.json({ ok: true });
}
