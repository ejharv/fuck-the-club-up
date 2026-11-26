import type { Metadata } from "next";
import { cf } from "@/lib/env";
import { WaitlistForm } from "./WaitlistForm";
import { waitlistCount, waitlistLine } from "@/lib/host-waitlist";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Host your own nights",
  description: "Throw the night, send one link, and everyone's photos and stories turn into one write-up. Get on the waitlist.",
  alternates: { canonical: "/host" },
};

const STEPS: Array<[string, string]> = [
  ["Make the night", "Name it, set the time and place. You get one party link."],
  ["Send the link", "Guests RSVP with a nickname. No app, no accounts."],
  ["Everyone drops photos", "On the night, the same link takes photos, videos and everyone's side of the story."],
  ["It becomes one post", "A draft gets written from what people sent. Everyone who was there signs off before it goes up, public or private."],
];

export default async function HostPage() {
  const env = await cf();
  const count = await waitlistCount(env.DB);
  return (
    <section className="mx-auto max-w-3xl px-4 pt-10 sm:px-6 sm:pt-14">
      <p className="mono text-pink">Coming soon</p>
      <h1 className="display mt-2 text-[clamp(3rem,13vw,6.5rem)] text-maize">Host your own nights</h1>
      <p className="mt-4 max-w-xl text-lg leading-snug sm:text-xl">
        Right now only the crew can throw nights here. We&apos;re opening it up. Get on the list and you&apos;ll be first in.
      </p>

      <ol className="mt-8 grid gap-3 sm:grid-cols-2">
        {STEPS.map(([t, d], i) => (
          <li key={t} className="flex gap-3 rounded-md border border-line bg-night-2 p-4">
            <span className="display grid h-9 w-9 shrink-0 place-items-center rounded-full bg-maize text-night">{i + 1}</span>
            <span>
              <strong className="block leading-snug">{t}</strong>
              <span className="mt-0.5 block text-sm leading-snug text-dim">{d}</span>
            </span>
          </li>
        ))}
      </ol>

      <h2 className="display mt-12 text-3xl sm:text-4xl">Get on the waitlist</h2>
      <p className="mt-2 text-lg text-maize">{waitlistLine(count)}</p>
      <WaitlistForm siteKey={env.TURNSTILE_SITE_KEY} />
      <p className="mt-8 text-sm text-dim">
        Same house rules for every host: no names or faces without a yes, nobody drives, water between rounds. Want off the list? Ask any crew member and you&apos;re gone.
      </p>
    </section>
  );
}
