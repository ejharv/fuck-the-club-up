import Link from "next/link";

/** "Host your own nights": the way onto the host waitlist, shown on every public page. */
export function HostCallout({ className = "" }: { className?: string }) {
  return (
    <section aria-labelledby="host-h" className={`rounded-md border-2 border-maize bg-night-2 p-5 sm:p-6 ${className}`}>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
        <div className="min-w-0">
          <p className="mono text-pink">Coming soon</p>
          <h2 id="host-h" className="display mt-1 text-3xl">Host your own nights</h2>
          <p className="mt-2 max-w-xl leading-snug">One link for the RSVPs, the photos and everyone&apos;s side of the story. Get on the waitlist and you&apos;ll be first in.</p>
        </div>
        <Link href="/host" className="inline-flex min-h-14 shrink-0 items-center justify-center rounded-full bg-maize px-8 text-lg font-bold text-night hover:bg-ink">
          Join the waitlist
        </Link>
      </div>
    </section>
  );
}
