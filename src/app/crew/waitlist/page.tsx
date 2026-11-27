import Link from "next/link";
import { redirect } from "next/navigation";
import { removeFromWaitlist } from "@/app/host/actions";
import { decryptText } from "@/lib/crypto";
import { cf } from "@/lib/env";
import { currentMember } from "@/lib/session";
import { CopyEmails } from "./CopyEmails";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";

export const dynamic = "force-dynamic";
export const metadata = { title: "Host waitlist", robots: { index: false } };

type Row = { id: string; name: string; email_enc: string; city: string | null; plans: string | null; created_at: string };

export default async function WaitlistAdmin() {
  const me = await currentMember();
  if (!me) redirect("/login?next=/crew/waitlist");
  if (me.role !== "admin") redirect("/");
  const env = await cf();
  const { results } = await env.DB.prepare("SELECT id, name, email_enc, city, plans, created_at FROM host_waitlist ORDER BY created_at DESC").all<Row>();
  const rows = await Promise.all(results.map(async (r) => ({ ...r, email: (await decryptText(env.AUTH_SECRET, r.email_enc)) ?? "(couldn't read)" })));
  return (
    <section className="mx-auto max-w-3xl px-4 pt-10 sm:px-6">
      <p className="mono">
        <Link href="/crew" className="tap -ml-2 text-dim hover:text-maize">← Crew</Link>
      </p>
      <h1 className="display mt-2 text-[clamp(3rem,9vw,5.5rem)]">Host waitlist</h1>
      <p className="mt-3 text-dim">
        {rows.length} {rows.length === 1 ? "person wants" : "people want"} to host. Sign-ups come from <Link href="/host" className="text-maize underline underline-offset-4">/host</Link>. Emails are only for telling them hosting is open.
      </p>
      {rows.length > 0 && <CopyEmails emails={rows.map((r) => r.email)} />}
      <ul className="mt-6 border-t border-line">
        {rows.map((r) => (
          <li key={r.id} className="border-b border-line py-4">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-bold text-ink">
                  {r.name}
                  {r.city && <span className="font-normal text-dim"> · {r.city}</span>}
                </p>
                <p className="truncate text-sm text-dim">{r.email}</p>
                {r.plans && <p className="mt-1.5 leading-snug">{r.plans}</p>}
                <p className="mono mt-1.5 text-dim">
                  {new Date(r.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Detroit" })}
                </p>
              </div>
              <form action={removeFromWaitlist} className="shrink-0">
                <input type="hidden" name="id" value={r.id} />
                <ConfirmSubmit message={`Take ${r.name} off the waitlist?`} className="inline-flex min-h-11 items-center px-2 text-sm text-dim underline underline-offset-4 hover:text-pink">Remove</ConfirmSubmit>
              </form>
            </div>
          </li>
        ))}
      </ul>
      {rows.length === 0 && <p className="mt-6 text-dim">Nobody yet. Share fucktheclubup.com/host.</p>}
    </section>
  );
}
