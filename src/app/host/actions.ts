"use server";

import { revalidatePath } from "next/cache";
import { cf } from "@/lib/env";
import { dropContext, requireHuman } from "@/lib/drop-context";
import { openEmail } from "@/lib/email";
import { EMAIL_RE, addToWaitlist } from "@/lib/host-waitlist";
import { ipHash, rateLimited, verifyTurnstile } from "@/lib/nights";
import { clean } from "@/lib/post-fields";
import { requireAdmin } from "@/lib/session";

export type WaitlistResult = { error: string } | { ok: true; again: boolean } | undefined;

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
  const again = await addToWaitlist(env, { name, email, city: clean(form.get("city"), 80), plans: clean(form.get("plans"), 500), source: "host-page" });
  revalidatePath("/host");
  return { ok: true, again };
}

/**
 * From a party link: the guest already passed the bot check there, so no second one.
 * They can type an email, or reuse the one they gave for this night (never sent back to the page).
 */
export async function joinHostWaitlistFromParty(_prev: WaitlistResult, form: FormData): Promise<WaitlistResult> {
  const ctx = await dropContext(String(form.get("token") ?? ""));
  if (!ctx || !requireHuman(ctx)) return { error: "Reload the page and try again." };
  const { env, night, device } = ctx;
  if (await rateLimited(env, `waitlist:${await ctx.ipHash()}`)) return { error: "Too many tries. Give it a minute." };
  let email = (clean(form.get("email"), 254) ?? "").toLowerCase();
  if (!email && form.get("useNightEmail") === "1") {
    const row = await env.DB.prepare("SELECT email_enc FROM night_emails WHERE night_id = ? AND device_id = ?").bind(night.id, device).first<{ email_enc: string }>();
    email = (row ? await openEmail(env.AUTH_SECRET, row.email_enc) : null) ?? "";
  }
  if (!EMAIL_RE.test(email)) return { error: "That email doesn't look right." };
  const rsvp = await env.DB.prepare("SELECT nickname FROM night_rsvps WHERE night_id = ? AND device_id = ?").bind(night.id, device).first<{ nickname: string }>();
  const name = clean(form.get("name"), 60) ?? rsvp?.nickname ?? "Guest";
  const again = await addToWaitlist(env, { name, email, source: "party", device });
  return { ok: true, again };
}

/** Admin: remove someone from the waitlist. */
export async function removeFromWaitlist(form: FormData) {
  await requireAdmin();
  const env = await cf();
  await env.DB.prepare("DELETE FROM host_waitlist WHERE id = ?").bind(String(form.get("id") ?? "")).run();
  revalidatePath("/crew/waitlist");
}
