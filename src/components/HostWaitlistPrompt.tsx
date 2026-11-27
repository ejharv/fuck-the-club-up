"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { joinHostWaitlistFromParty, type WaitlistResult } from "@/app/host/actions";

const DISMISS_KEY = "ftcu-host-waitlist";
// Some in-app browsers and private modes throw on storage: never let that break the party page.
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* not remembered, that's fine */ } },
};

/**
 * Shown on a party link once someone's in: "want to throw your own?". One tap if they already
 * gave an email for this night; otherwise one field. Hidden once they join or say no thanks.
 */
export function HostWaitlistPrompt({ token, nickname, emailHint, line }: { token: string; nickname: string | null; emailHint: string | null; line: string }) {
  const [state, action, pending] = useActionState<WaitlistResult, FormData>(joinHostWaitlistFromParty, undefined);
  const [hidden, setHidden] = useState(true);
  const [typing, setTyping] = useState(!emailHint);
  useEffect(() => setHidden(store.get(DISMISS_KEY) === "no"), []);
  useEffect(() => {
    if (state && "ok" in state) store.set(DISMISS_KEY, "joined");
  }, [state]);
  if (hidden) return null;

  if (state && "ok" in state) {
    return (
      <section role="status" className="mt-8 rounded-md border-2 border-dashed border-maize p-4 sm:p-5">
        <p className="display text-2xl text-maize">{state.again ? "You were already on it." : "You're on the host list."}</p>
        <p className="mt-1 text-dim">We&apos;ll email you once, when hosting opens up.</p>
      </section>
    );
  }

  return (
    <section aria-labelledby="host-wl-h" className="mt-8 rounded-md border-2 border-maize bg-night-2 p-4 sm:p-5">
      <p className="mono text-pink">Coming soon</p>
      <h2 id="host-wl-h" className="display mt-1 text-3xl">Throw your own nights here</h2>
      <p className="mt-2 leading-snug">
        Same thing as this, but your party: one link for RSVPs, photos and everyone&apos;s story, turned into one post.{" "}
        <strong className="text-maize">{line}</strong>
      </p>
      <form action={action} className="mt-4 space-y-3">
        <input type="hidden" name="token" value={token} />
        {nickname && <input type="hidden" name="name" value={nickname} />}
        {typing ? (
          <>
            <label htmlFor="host-wl-email" className="sr-only">Email</label>
            <input
              id="host-wl-email"
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              inputMode="email"
              placeholder="Your email"
              className="field text-lg"
            />
            <button disabled={pending} className="flex min-h-14 w-full items-center justify-center rounded-full bg-maize px-6 py-2 text-center text-lg font-bold leading-tight text-night hover:bg-ink disabled:opacity-60">
              {pending ? "Adding you…" : "Put me on the list"}
            </button>
          </>
        ) : (
          <>
            <input type="hidden" name="useNightEmail" value="1" />
            <button disabled={pending} className="flex min-h-14 w-full items-center justify-center rounded-full bg-maize px-6 py-2 text-center text-lg font-bold leading-tight text-night hover:bg-ink disabled:opacity-60">
              {pending ? "Adding you…" : `Add me with ${emailHint}`}
            </button>
            <button type="button" onClick={() => setTyping(true)} className="mono tap -ml-2 text-dim underline underline-offset-4">Use a different email</button>
          </>
        )}
        {state && "error" in state && <p role="alert" className="text-pink">{state.error}</p>}
      </form>
      <p className="mt-2 flex flex-wrap items-center gap-x-4 text-sm text-dim">
        <span>Only used to tell you when it opens. Encrypted.</span>
        <Link href="/host" className="tap -ml-2 underline underline-offset-4 hover:text-ink">More</Link>
        <button
          type="button"
          onClick={() => {
            store.set(DISMISS_KEY, "no");
            setHidden(true);
          }}
          className="tap -ml-2 underline underline-offset-4 hover:text-ink"
        >
          No thanks
        </button>
      </p>
    </section>
  );
}
