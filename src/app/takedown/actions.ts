"use server";

import { cf } from "@/lib/env";
import { ipHash, rateLimited, verifyTurnstile } from "@/lib/nights";
import { clean } from "@/lib/post-fields";

export type TakedownResult = { error: string } | { ok: true } | undefined;

/** Public: anyone can ask for something to come down. Turnstile + rate limit against spam. */
export async function requestTakedown(_prev: TakedownResult, form: FormData): Promise<TakedownResult> {
  const env = await cf();
  if (await rateLimited(env, `takedown:${await ipHash(env.AUTH_SECRET)}`)) return { error: "Too many requests. Try again in a minute." };
  const turnstile = String(form.get("cf-turnstile-response") ?? "");
  if (!(await verifyTurnstile(env, turnstile, null))) return { error: "Couldn't confirm you're a person. Reload and try again." };
  const post = await env.DB.prepare("SELECT id FROM posts WHERE slug = ?").bind(String(form.get("post") ?? "")).first<{ id: string }>();
  if (!post) return { error: "That post doesn't exist anymore." };
  const mediaId = String(form.get("mediaId") ?? "");
  // "u:<key>" is a photo from the night's album that isn't in the post itself.
  const uploadKey = mediaId.startsWith("u:") ? mediaId.slice(2) : null;
  const media =
    mediaId && !uploadKey
      ? await env.DB.prepare("SELECT id FROM media WHERE id = ? AND post_id = ?").bind(mediaId, post.id).first<{ id: string }>()
      : null;
  const upload = uploadKey
    ? await env.DB.prepare("SELECT u.r2_key FROM night_uploads u JOIN nights n ON n.id = u.night_id WHERE n.post_id = ? AND u.r2_key = ?")
        .bind(post.id, uploadKey)
        .first<{ r2_key: string }>()
    : null;
  const reason = clean(form.get("reason"), 1000);
  if (!media && !upload && !reason) return { error: "Pick the photo, or tell us what should come down." };
  await env.DB.prepare(
    "INSERT INTO takedown_requests (id, post_id, media_id, upload_key, contact, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), post.id, media?.id ?? null, upload?.r2_key ?? null, clean(form.get("contact"), 200), reason, new Date().toISOString())
    .run();
  return { ok: true };
}
