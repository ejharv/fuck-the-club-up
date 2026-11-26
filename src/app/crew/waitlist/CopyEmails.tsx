"use client";

import { useState } from "react";

export function CopyEmails({ emails }: { emails: string[] }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(emails.join(", ")).catch(() => {});
        setDone(true);
        setTimeout(() => setDone(false), 2000);
      }}
      className="mt-4 inline-flex min-h-11 items-center rounded-full border-2 border-maize px-5 font-bold text-maize hover:bg-maize hover:text-night"
    >
      {done ? "Copied" : `Copy all ${emails.length} emails`}
    </button>
  );
}
