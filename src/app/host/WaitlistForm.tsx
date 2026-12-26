"use client";

import Script from "next/script";
import { useActionState, useEffect, useRef } from "react";
import { joinHostWaitlist, type WaitlistResult } from "./actions";

type Turnstile = { render: (el: HTMLElement, o: { sitekey: string; theme: "dark" }) => string | undefined; reset: (id: string) => void; remove: (id: string) => void };
const turnstile = () => (window as unknown as { turnstile?: Turnstile }).turnstile;

export function WaitlistForm({ siteKey }: { siteKey: string }) {
  const [state, action, pending] = useActionState<WaitlistResult, FormData>(joinHostWaitlist, undefined);
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | undefined>(undefined);
  // Drawn by hand: the script only draws by itself once, so coming back to this page would have no check.
  const drawCheck = () => {
    if (box.current && !widget.current) widget.current = turnstile()?.render(box.current, { sitekey: siteKey, theme: "dark" });
  };
  useEffect(
    () => () => {
      if (widget.current) turnstile()?.remove(widget.current);
      widget.current = undefined;
    },
    [],
  );
  // Each check works once, so a failed try needs a new one.
  useEffect(() => {
    if (state && "error" in state && widget.current) turnstile()?.reset(widget.current);
  }, [state]);
  if (state && "ok" in state) {
    return (
      <div role="status" className="mt-8 rounded-md border-2 border-dashed border-maize p-5">
        <p className="display text-3xl text-maize">You&apos;re on the list.</p>
        <p className="mt-2 text-lg leading-snug">We&apos;ll email you once, when hosting opens up. That&apos;s it. No newsletter.</p>
      </div>
    );
  }
  return (
    <form action={action} className="mt-8 space-y-5">
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" onReady={drawCheck} />
      <div>
        <label htmlFor="name" className="mb-2 block font-bold">Name or nickname</label>
        <input id="name" name="name" required maxLength={60} autoComplete="given-name" className="field text-lg" />
      </div>
      <div>
        <label htmlFor="email" className="mb-2 block font-bold">Email</label>
        <input id="email" name="email" type="email" required maxLength={254} autoComplete="email" inputMode="email" className="field text-lg" />
        <p className="mt-1.5 text-sm text-dim">Only to tell you when hosting opens. Encrypted, never shown to anyone, never sold.</p>
      </div>
      <div>
        <label htmlFor="city" className="mb-2 block font-bold">Where would you host? <span className="font-normal text-dim">(optional)</span></label>
        <input id="city" name="city" maxLength={80} autoComplete="address-level2" placeholder="Ann Arbor, Grand Rapids, Detroit…" className="field text-lg" />
      </div>
      <div>
        <label htmlFor="plans" className="mb-2 block font-bold">What kind of nights? <span className="font-normal text-dim">(optional)</span></label>
        <textarea id="plans" name="plans" rows={3} maxLength={500} placeholder="House parties, bar crawls, birthdays, a monthly thing with the group chat…" className="field text-lg" />
      </div>
      <div ref={box} className="min-h-[65px]" />
      {state && "error" in state && <p role="alert" className="rounded-md border border-pink/60 bg-pink/10 p-4">{state.error}</p>}
      <button disabled={pending} className="flex min-h-14 w-full items-center justify-center rounded-full bg-maize px-8 text-lg font-bold text-night hover:bg-ink disabled:opacity-60 sm:w-auto">
        {pending ? "Adding you…" : "Put me on the list"}
      </button>
    </form>
  );
}
