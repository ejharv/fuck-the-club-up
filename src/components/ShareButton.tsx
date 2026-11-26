"use client";

import { useState } from "react";

/** Opens the phone's share sheet with the post link; copies it where there's no share sheet. */
export function ShareButton({ url, title, text }: { url: string; title: string; text?: string | null }) {
  const [copied, setCopied] = useState(false);
  async function onClick() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, text: text ?? undefined, url });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return; // closed the sheet
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt("Copy this link", url);
    }
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-maize px-5 font-bold text-maize hover:bg-maize hover:text-night"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
      </svg>
      <span aria-live="polite">{copied ? "Link copied" : "Share"}</span>
    </button>
  );
}
