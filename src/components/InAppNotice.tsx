"use client";

import { useEffect, useState } from "react";
import { browserEnv, browserName, openOutHref, type BrowserEnv } from "@/lib/in-app";

type Phase = "invite" | "live" | "after" | "dropped";

/** What the guest can do here, and what a real browser keeps for them, by phase. */
const WHY: Record<Phase, (app: string, browser: string) => string> = {
  invite: (app, browser) => `You can RSVP here, but ${app} doesn't always keep you signed in. Open it in ${browser} so your RSVP is still there on the night.`,
  live: (app, browser) => `You can add photos here, but ${app} doesn't always keep you signed in. Open it in ${browser} so you can come back and add more.`,
  after: (app, browser) => `You can read the draft here, but ${app} doesn't always keep you signed in. Open it in ${browser} so you can come back to it.`,
  dropped: (app, browser) => `It works here, but ${browser} keeps you signed in next time.`,
};

/** Shown only inside Snapchat/Instagram/etc.: the page works here, but a real browser remembers you. */
export function InAppNotice({ phase = "invite", meUrl = null }: { phase?: Phase; meUrl?: string | null }) {
  const [env, setEnv] = useState<BrowserEnv | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => setEnv(browserEnv()), []);
  if (!env?.inApp || hidden) return null;
  // With a personal link, the real browser opens signed in as this guest (RSVP, story and all).
  const href = openOutHref(meUrl ? new URL(meUrl, location.href).href : location.href.split("#")[0], env);
  return (
    <div role="note" className="mb-6 rounded-md border border-maize bg-maize/10 p-4">
      <p className="font-bold">You opened this in {env.inApp}.</p>
      <p className="mt-1 text-sm leading-snug text-dim">
        {WHY[phase](env.inApp, browserName(env))}
        {env.ios || env.android ? "" : ` Tap ••• and choose "Open in browser".`}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {(env.ios || env.android) && (
          <a href={href} className="inline-flex min-h-12 items-center rounded-full bg-maize px-5 font-bold text-night hover:bg-ink">
            Open in {browserName(env)}
          </a>
        )}
        <button type="button" onClick={() => setHidden(true)} className="inline-flex min-h-12 items-center rounded-full border border-ink px-5 font-bold hover:border-maize hover:text-maize">
          Stay here
        </button>
      </div>
      {(env.ios || env.android) && <p className="mt-2 text-xs text-dim">Button not working? Tap ••• (top corner) → &quot;Open in browser&quot;.</p>}
    </div>
  );
}
