import "server-only";
import { ALLOWED_TYPES } from "./media-rules";

type EditRow = { r2_key: string; content_type: string; caption: string | null; copied_key: string | null };

/** Copies an edit from the private album to the public bucket. Null if the file is gone. */
export async function publishEditFile(env: CloudflareEnv, key: string, contentType: string): Promise<string | null> {
  const obj = await env.INBOX.get(key);
  const type = ALLOWED_TYPES[contentType];
  if (!obj || type?.kind !== "video") return null;
  const dst = `media/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${type.ext}`;
  await env.MEDIA.put(dst, obj.body, { httpMetadata: { contentType } });
  return dst;
}

/** Puts a night's saved edit in its post (at the top of the photos and videos), or takes it out. */
export async function setEditInPost(env: CloudflareEnv, night: { id: string; post_id: string | null }, on: boolean): Promise<{ error: string } | { ok: true }> {
  const { DB } = env;
  const edit = await DB.prepare(
    "SELECT r2_key, content_type, caption, copied_key FROM night_uploads WHERE night_id = ? AND is_edit = 1 AND uploaded = 1 ORDER BY created_at DESC LIMIT 1",
  )
    .bind(night.id)
    .first<EditRow>();
  if (!edit) return { error: "Save the video first." };

  // Not dropped yet: keep/toss decides, and the drop does the copying.
  if (!night.post_id) {
    await DB.prepare("UPDATE night_uploads SET decision = ? WHERE r2_key = ?").bind(on ? "keep" : "pending", edit.r2_key).run();
    return { ok: true };
  }

  const shown = edit.copied_key
    ? await DB.prepare("SELECT id FROM media WHERE post_id = ? AND r2_key = ?").bind(night.post_id, edit.copied_key).first<{ id: string }>()
    : null;
  if (on === Boolean(shown)) return { ok: true };

  if (!on) {
    await DB.batch([
      DB.prepare("DELETE FROM media WHERE id = ?").bind(shown!.id),
      DB.prepare("UPDATE night_uploads SET copied_key = NULL, decision = 'pending' WHERE r2_key = ?").bind(edit.r2_key),
    ]);
    await env.MEDIA.delete(edit.copied_key!);
    return { ok: true };
  }

  const dst = await publishEditFile(env, edit.r2_key, edit.content_type);
  if (!dst) return { error: "That video isn't in the album anymore. Record it again." };
  await DB.batch([
    DB.prepare(
      `INSERT INTO media (id, post_id, position, kind, r2_key, url, content_type, caption)
       SELECT ?, ?, COALESCE(MIN(position), 1) - 1, 'video', ?, NULL, ?, ? FROM media WHERE post_id = ?`,
    ).bind(crypto.randomUUID(), night.post_id, dst, edit.content_type, edit.caption, night.post_id),
    DB.prepare("UPDATE night_uploads SET copied_key = ?, decision = 'keep' WHERE r2_key = ?").bind(dst, edit.r2_key),
  ]);
  return { ok: true };
}
