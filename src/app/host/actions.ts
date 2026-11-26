"use server";

import { revalidatePath } from "next/cache";
import { cf } from "@/lib/env";
import { encryptText, hmacHex } from "@/lib/crypto";
import { ipHash, rateLimited, verifyTurnstile } from "@/lib/nights";
import { clean } from "@/lib/post-fields";
import { requireAdmin } from "@/lib/session";

export type WaitlistResult = { error: string } | { ok: true; again: boolean } | undefined;

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

/** Public: join the waitlist to host your own nights. Turnstile + rate limit against spam. */
export async function joinHostWaitlist(_prev: WaitlistResult, form: FormData): Promise<WaitlistResult> {
  const env = await cf();
  if (await rateLimited(env, `waitlist:${await ipHash(env.AUTH_SECRET)}`)) return { error: "Too many tries. Give it a minute." };
  const name = clean(form.get("name"), 60);
  const email = (clean(form.get("email"), 254) ?? "").toLowerCase();
  if (!name) return { error: "What should we call you?" };
  if (!EMAIL_RE.test(email)) return { error: "That email doesn't look right." };
  const turnstile = String(form.get("cf-turnstile-response") ?? "");
  if (!(await verifyTurnstile(env, turnstile, null))) return { error: "Couldn't confirm you're a person. Reload and try again." };

  const hash = await hmacHex(env.AUTH_SECRET, `waitlist:${email}`);
  const again = Boolean(await env.DB.prepare("SELECT 1 FROM host_waitlist WHERE email_hash = ?").bind(hash).first());
  await env.DB.prepare(
    `INSERT INTO host_waitlist (id, name, email_enc, email_hash, city, plans, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (email_hash) DO UPDATE SET name = excluded.name, city = excluded.city, plans = excluded.plans`,
  )
    .bind(crypto.randomUUID(), name, await encryptText(env.AUTH_SECRET, email), hash, clean(form.get("city"), 80), clean(form.get("plans"), 500), new Date().toISOString())
    .run();
  return { ok: true, again };
}

/** Admin: remove someone from the waitlist. */
export async function removeFromWaitlist(form: FormData) {
  await requireAdmin();
  const env = await cf();
  await env.DB.prepare("DELETE FROM host_waitlist WHERE id = ?").bind(String(form.get("id") ?? "")).run();
  revalidatePath("/crew/waitlist");
}
