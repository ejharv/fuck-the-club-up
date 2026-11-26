"use client";

import { useRef, useState } from "react";

/**
 * "Save" for album photos and videos. On phones that can share files (iOS Safari, Android Chrome)
 * it opens the share sheet with the file itself, which offers "Save Image" / "Save Video" to the
 * camera roll. Everywhere else it's a plain download.
 */
export function SaveToPhotos({ src, kind, label }: { src: string; kind: string; label: string }) {
  const file = useRef<File | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "again">("idle");
  const download = `${src}${src.includes("?") ? "&" : "?"}dl=1`;

  const canShareFiles = () =>
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    // Desktop browsers with share support would rather just download.
    window.matchMedia("(pointer: coarse)").matches;

  async function share(f: File) {
    try {
      await navigator.share({ files: [f] });
      setState("idle");
    } catch (e) {
      // Safari drops the tap's permission while the file downloads: ask for one more tap.
      if (e instanceof DOMException && e.name === "NotAllowedError") setState("again");
      else setState("idle"); // AbortError: they closed the sheet.
    }
  }

  async function onClick(e: React.MouseEvent<HTMLAnchorElement>) {
    if (kind === "audio" || !canShareFiles()) return; // normal download link
    e.preventDefault();
    if (file.current) return share(file.current);
    setState("loading");
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const type = blob.type || (kind === "video" ? "video/mp4" : "image/jpeg");
      const name = src.split("/").pop()?.split("?")[0] || (kind === "video" ? "video.mp4" : "photo.jpg");
      const f = new File([blob], name, { type });
      if (!navigator.canShare({ files: [f] })) {
        window.location.href = download;
        setState("idle");
        return;
      }
      file.current = f;
      await share(f);
    } catch {
      window.location.href = download;
      setState("idle");
    }
  }

  return (
    <a
      href={download}
      onClick={onClick}
      aria-label={label}
      aria-busy={state === "loading"}
      className="mono inline-flex min-h-11 shrink-0 items-center px-2 text-maize underline underline-offset-4"
    >
      {state === "loading" ? "Getting…" : state === "again" ? "Tap to save" : "Save ↓"}
    </a>
  );
}
