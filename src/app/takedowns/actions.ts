"use server";

import { revalidatePath } from "next/cache";
import { cf } from "@/lib/env";
import { requireAdmin } from "@/lib/session";

export async function resolveTakedown(form: FormData): Promise<void> {
  await requireAdmin();
  const env = await cf();
  await env.DB.prepare("UPDATE takedown_requests SET status = 'done', resolved_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), String(form.get("id") ?? ""))
    .run();
  revalidatePath("/takedowns");
}

/** Takedown of a photo that's only in a night's album: toss it so it leaves the album, then close the request. */
export async function removeFromAlbum(form: FormData): Promise<void> {
  await requireAdmin();
  const env = await cf();
  const id = String(form.get("id") ?? "");
  const t = await env.DB.prepare(
    "SELECT t.upload_key, n.id AS night_id FROM takedown_requests t JOIN nights n ON n.post_id = t.post_id WHERE t.id = ?",
  )
    .bind(id)
    .first<{ upload_key: string | null; night_id: string }>();
  if (t?.upload_key) {
    await env.DB.prepare("UPDATE night_uploads SET decision = 'toss' WHERE r2_key = ? AND night_id = ?").bind(t.upload_key, t.night_id).run();
  }
  await env.DB.prepare("UPDATE takedown_requests SET status = 'done', resolved_at = ? WHERE id = ?").bind(new Date().toISOString(), id).run();
  revalidatePath("/takedowns");
}
