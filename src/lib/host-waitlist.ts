import "server-only";
import { encryptText, hmacHex } from "./crypto";

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

/** Adds (or updates) someone on the host waitlist. Returns true if they were already on it. */
export async function addToWaitlist(
  env: CloudflareEnv,
  w: { name: string; email: string; city?: string | null; plans?: string | null; source: "host-page" | "party"; device?: string | null },
): Promise<boolean> {
  const email = w.email.trim().toLowerCase();
  const hash = await hmacHex(env.AUTH_SECRET, `waitlist:${email}`);
  const again = Boolean(await env.DB.prepare("SELECT 1 FROM host_waitlist WHERE email_hash = ?").bind(hash).first());
  await env.DB.prepare(
    `INSERT INTO host_waitlist (id, name, email_enc, email_hash, city, plans, source, device_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (email_hash) DO UPDATE SET name = excluded.name,
       city = COALESCE(excluded.city, host_waitlist.city), plans = COALESCE(excluded.plans, host_waitlist.plans),
       device_id = COALESCE(excluded.device_id, host_waitlist.device_id)`,
  )
    .bind(crypto.randomUUID(), w.name, await encryptText(env.AUTH_SECRET, email), hash, w.city ?? null, w.plans ?? null, w.source, w.device ?? null, new Date().toISOString())
    .run();
  return again;
}

export async function waitlistCount(DB: D1Database): Promise<number> {
  return (await DB.prepare("SELECT COUNT(*) AS n FROM host_waitlist").first<{ n: number }>())?.n ?? 0;
}

export async function deviceOnWaitlist(DB: D1Database, device: string | null): Promise<boolean> {
  if (!device) return false;
  return Boolean(await DB.prepare("SELECT 1 FROM host_waitlist WHERE device_id = ?").bind(device).first());
}

/** "12 people are on the list" / "Be one of the first". */
export function waitlistLine(n: number): string {
  if (n <= 0) return "Be one of the first.";
  return `${n} ${n === 1 ? "person is" : "people are"} on the list.`;
}
