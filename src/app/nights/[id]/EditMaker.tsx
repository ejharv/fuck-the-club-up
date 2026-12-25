"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildTimeline, timelineSeconds, type EditPlan } from "@/lib/edit-plan";
import { scanUploads, type EditUpload } from "@/lib/edit-media";
import { EDIT_H, EDIT_W, EditPlayer, loadStills, recordType, type Stills } from "@/lib/edit-player";
import { putWithProgress } from "@/lib/scrub-photo";
import { btnGhost, btnMaize, btnMaizeOutline } from "./buttons";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

/** Makes, plays and saves a night's edit. All the video work happens in this browser. */
export function EditMaker({
  nightId,
  uploads,
  savedPlan,
  used,
  max,
  dropped,
  hasSaved,
}: {
  nightId: string;
  uploads: EditUpload[];
  savedPlan: EditPlan | null;
  used: number;
  max: number;
  dropped: boolean;
  hasSaved: boolean;
}) {
  const router = useRouter();
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<EditPlayer | null>(null);
  const [plan, setPlan] = useState(savedPlan);
  const [stills, setStills] = useState<Stills | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<"idle" | "playing" | "recording">("idle");
  const [time, setTime] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [request, setRequest] = useState("");
  const [video, setVideo] = useState<{ blob: Blob; url: string } | null>(null);
  const [inAlbum, setInAlbum] = useState(false);

  const byId = useMemo(() => new Map(uploads.map((u) => [u.id, u])), [uploads]);
  const segs = useMemo(() => (plan && stills ? buildTimeline(plan, new Set([...stills.keys()].filter((id) => byId.has(id)))) : []), [plan, stills, byId]);
  const total = timelineSeconds(segs);

  useEffect(() => () => player.current?.stop(), []);
  useEffect(() => {
    if (video) return () => URL.revokeObjectURL(video.url);
  }, [video]);
  useEffect(() => {
    if (!stills || !segs.length || !canvas.current) return;
    const p = new EditPlayer(canvas.current, segs, stills, byId);
    void p.poster();
    return () => p.stop();
  }, [segs, stills, byId]);

  const attempt = async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(null);
      setMode("idle");
    }
  };

  const load = async (p: EditPlan) => {
    setBusy("Loading the footage…");
    const s = await loadStills(p, uploads, (done, of) => setBusy(`Loading the footage: ${done} of ${of}`));
    setStills(s);
  };

  const make = () =>
    attempt(async () => {
      setNotice(null);
      setBusy(`Going through the camera roll: 0 of ${uploads.length}`);
      const scan = await scanUploads(uploads, (done) => setBusy(`Going through the camera roll: ${done} of ${uploads.length}`));
      if (!scan.files.length) throw new Error("This browser couldn't read any of those files. Try Chrome or Safari on a computer.");
      setBusy("Cutting the edit. This takes a minute or two, so keep this tab open…");
      const res = await fetch(`/api/nights/${nightId}/edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ files: scan.files, sheets: scan.sheets, request }),
      });
      const out = (await res.json().catch(() => ({}))) as { plan?: EditPlan; error?: string };
      if (!res.ok || !out.plan) throw new Error(out.error ?? "Couldn't cut the edit. Try again.");
      setStills(null);
      setVideo(null);
      setInAlbum(false);
      setPlan(out.plan);
      setRequest("");
      if (scan.unreadable) setNotice(`${files(scan.unreadable)} couldn't be read in this browser, so ${scan.unreadable === 1 ? "it isn't" : "they aren't"} in the edit. iPhone videos sometimes need Safari.`);
      await load(out.plan);
      router.refresh(); // the count of edits used
    });

  const play = (record: boolean) =>
    attempt(async () => {
      if (!stills || !canvas.current) return;
      const p = new EditPlayer(canvas.current, segs, stills, byId);
      player.current = p;
      setTime(0);
      setMode(record ? "recording" : "playing");
      const blob = await p.play({ record, onTime: setTime });
      if (blob?.size) {
        setVideo({ blob, url: URL.createObjectURL(blob) });
        setInAlbum(false);
      }
    });

  const save = () =>
    attempt(async () => {
      if (!video || !plan) return;
      setBusy("Saving to the album…");
      const url = `/api/nights/${nightId}/edit/video`;
      const post = async (method: string, body: unknown) => {
        const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const out = (await res.json().catch(() => ({}))) as { key: string; uploadUrl: string; headers: Record<string, string>; error?: string };
        if (!res.ok) throw new Error(out.error ?? "Couldn't save the video. Try again.");
        return out;
      };
      const signed = await post("POST", { contentType: video.blob.type, size: video.blob.size, title: plan.title });
      await putWithProgress(signed.uploadUrl, video.blob, signed.headers, (p) => setBusy(`Saving to the album: ${Math.round(p * 100)}%`));
      await post("PUT", { key: signed.key });
      setInAlbum(true);
      router.refresh();
    });

  const running = mode !== "idle";
  const locked = running || busy !== null;
  const spent = used >= max;
  const ext = video?.blob.type === "video/mp4" ? "mp4" : "webm";

  return (
    <>
      <p className="text-dim">
        Turns everything people uploaded into one funny vertical video, with captions, beats and sound effects. Tossed files stay out. Only hosts see it until you put it in the album.
      </p>
      {uploads.length === 0 ? (
        <p className="mt-3 text-dim">It needs at least one photo or video to work from.</p>
      ) : (
        <div className="mt-4 grid gap-3">
          {plan && (
            <div>
              <label htmlFor="edit-request" className="mb-1 block text-sm font-bold">What should change? (optional)</label>
              <input id="edit-request" value={request} onChange={(e) => setRequest(e.target.value)} maxLength={600} disabled={locked} placeholder="More of the karaoke, lose the shot of the receipt" className="field" />
            </div>
          )}
          <div className="grid gap-2 sm:flex sm:flex-wrap sm:gap-3">
            {plan && !stills && (
              <button type="button" disabled={locked} onClick={() => attempt(() => load(plan))} className={btnMaize}>Open the edit</button>
            )}
            <button type="button" disabled={locked || spent} onClick={make} className={plan ? btnMaizeOutline : btnMaize}>
              {!plan ? "Make the edit" : request.trim() ? "Recut with that change" : "Try a different cut"}
            </button>
          </div>
          <p className="mono text-dim">{used} of {max} edits used</p>
        </div>
      )}
      {busy && <p role="status" className="mt-3 text-maize">{busy}</p>}
      {error && <p role="alert" className="mt-3 rounded-md border border-pink/60 bg-pink/10 p-3 text-sm">{error}</p>}
      {notice && <p className="mt-3 text-sm text-dim">{notice}</p>}

      {plan && stills && segs.length === 0 && <p className="mt-4 text-dim">None of the files in this edit are around anymore. Make a new one.</p>}
      {plan && stills && segs.length > 0 && (
        <div className="mt-6 grid gap-5 sm:grid-cols-[minmax(0,18rem)_1fr]">
          <canvas ref={canvas} width={EDIT_W} height={EDIT_H} role="img" aria-label={`Preview of the edit: ${plan.title}`} className="mx-auto w-full max-w-72 rounded-md border border-line bg-black" />
          <div className="min-w-0">
            <h3 className="display text-2xl">{plan.title}</h3>
            <p className="mono mt-2 text-dim">{running ? `${clock(time)} / ${clock(total)}` : clock(total)}</p>
            <div className="mt-4 grid gap-2 sm:flex sm:flex-wrap sm:gap-3">
              {running ? (
                <button type="button" onClick={() => player.current?.stop()} className={btnGhost}>{mode === "recording" ? "Cancel recording" : "Stop"}</button>
              ) : (
                <>
                  <button type="button" disabled={locked} onClick={() => play(false)} className={btnMaize}>Play with sound</button>
                  <button type="button" disabled={locked || !recordType()} onClick={() => play(true)} className={btnMaizeOutline}>{video ? "Record it again" : "Record the video"}</button>
                </>
              )}
            </div>
            <p className="mt-3 text-sm text-dim">
              {!recordType()
                ? "This browser can play the edit but can't record it. Open this page in Chrome or Safari to get the video."
                : mode === "recording"
                  ? "Recording as it plays. Leave this tab open and in front."
                  : "Watch it all the way through first and check the house rules. Recording plays it once and takes as long as the edit."}
            </p>

            {video && !running && (
              <div className="mt-5 rounded-md border-2 border-dashed border-maize p-4">
                <p className="font-bold">The video&apos;s ready ({(video.blob.size / 1048576).toFixed(1)} MB).</p>
                <div className="mt-3 grid gap-2 sm:flex sm:flex-wrap sm:gap-3">
                  <a href={video.url} download={`the-edit.${ext}`} className={btnGhost}>Download</a>
                  <button type="button" disabled={locked || inAlbum} onClick={save} className={btnMaize}>
                    {inAlbum ? "In the album" : hasSaved ? "Replace the one in the album" : "Put it in the album"}
                  </button>
                </div>
                <p className="mt-3 text-sm text-dim">
                  {inAlbum
                    ? dropped
                      ? "Everyone with the link can see it if the album is shared. This night already dropped, so it won't be in the post."
                      : "Everyone with the link can see it if the album is shared. To put it in the post, mark it Keep under Photos and videos."
                    : "In the album, everyone with this night's link can watch and download it."}
                </p>
              </div>
            )}

            {plan.held.length > 0 && (
              <details className="mt-5 text-sm">
                <summary className="min-h-11 cursor-pointer py-3 text-dim">{files(plan.held.length)} left out on purpose</summary>
                <ul className="grid grid-cols-3 gap-2">
                  {plan.held.map((h) => {
                    const u = byId.get(h.id);
                    return u ? (
                      <li key={h.id}>
                        {u.kind === "photo" ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={u.src} alt="" loading="lazy" className="aspect-square w-full rounded object-cover" />
                        ) : (
                          <video src={u.src} controls playsInline preload="metadata" className="aspect-square w-full rounded bg-black object-cover" />
                        )}
                        <p className="mt-1 leading-snug text-dim">{h.why}</p>
                      </li>
                    ) : null;
                  })}
                </ul>
              </details>
            )}
          </div>
        </div>
      )}
    </>
  );
}
