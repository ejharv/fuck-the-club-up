/**
 * Browser-side: pulls stills out of a night's photos and videos, for the
 * contact sheets the model looks at and for the player.
 */
export type EditUpload = { id: string; kind: "photo" | "video"; src: string };

const SHEET = 1092; // the largest square the model reads without shrinking it
const MAX_SHEETS = 12;

export async function pool<T>(items: T[], size: number, work: (item: T, index: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await work(items[i], i);
      }
    }),
  );
}

function shrink(source: CanvasImageSource, w: number, h: number, edge: number): HTMLCanvasElement {
  const scale = Math.min(1, edge / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  c.getContext("2d")!.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

export async function grabPhoto(src: string, edge: number): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return shrink(img, img.naturalWidth, img.naturalHeight, edge);
}

/** Resolves on `event`, rejects on a media error or timeout. */
export function once(v: HTMLVideoElement, event: string, ms = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      clearTimeout(timer);
      v.removeEventListener(event, ok);
      v.removeEventListener("error", no);
      fn();
    };
    const ok = () => done(resolve);
    const no = () => done(() => reject(new Error("This browser can't play that video.")));
    const timer = setTimeout(no, ms);
    v.addEventListener(event, ok);
    v.addEventListener("error", no);
  });
}

export async function seek(v: HTMLVideoElement, to: number) {
  const seeked = once(v, "seeked");
  v.currentTime = to;
  await seeked;
}

export async function grabFrames(src: string, count: number, edge: number): Promise<{ duration: number; frames: Array<{ at: number; image: HTMLCanvasElement }> }> {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  try {
    const loaded = once(v, "loadeddata", 30_000);
    v.src = src;
    await loaded;
    if (!v.videoWidth) throw new Error("No picture in that video.");
    if (!Number.isFinite(v.duration)) await seek(v, 1e7); // browser-recorded clips only learn their length at the end
    const duration = Number.isFinite(v.duration) ? v.duration : v.currentTime;
    const n = Math.max(1, Math.min(count, Math.ceil(duration / 1.5)));
    const frames = [];
    for (let i = 0; i < n; i++) {
      const at = (duration * (i + 0.5)) / n;
      await seek(v, at);
      frames.push({ at, image: shrink(v, v.videoWidth, v.videoHeight, edge) });
    }
    return { duration, frames };
  } finally {
    v.removeAttribute("src");
    v.load();
  }
}

const gridFor = (tiles: number) => {
  let g = 2;
  while (Math.ceil(tiles / (g * g)) > MAX_SHEETS) g++;
  return g;
};

export type Scan = { files: Array<{ id: string; duration: number }>; sheets: string[]; unreadable: number };

/** Every file as numbered tiles on up to twelve contact sheets, however big the night was. */
export async function scanUploads(uploads: EditUpload[], onProgress: (done: number) => void): Promise<Scan> {
  const videos = uploads.filter((u) => u.kind === "video").length;
  const photos = uploads.length - videos;
  // As many looks at each video as fit while tiles stay readable (3 by 3).
  const perVideo = [6, 5, 4, 3, 2].find((n) => photos + videos * n <= MAX_SHEETS * 9) ?? (photos + videos * 2 <= MAX_SHEETS * 25 ? 2 : 1);
  const edge = Math.floor(SHEET / gridFor(photos + videos * perVideo));

  const found: Array<{ duration: number; frames: Array<{ at: number; image: HTMLCanvasElement }> } | null> = [];
  let done = 0;
  await pool(uploads, 3, async (u, i) => {
    try {
      found[i] = u.kind === "photo" ? { duration: 0, frames: [{ at: 0, image: await grabPhoto(u.src, edge) }] } : await grabFrames(u.src, perVideo, edge);
    } catch {
      found[i] = null; // unreadable here (some phone formats): leave it out of the edit
    }
    onProgress(++done);
  });

  const files: Scan["files"] = [];
  const tiles: Array<{ label: string; image: HTMLCanvasElement }> = [];
  uploads.forEach((u, i) => {
    const f = found[i];
    if (!f) return;
    files.push({ id: u.id, duration: Math.round(f.duration * 100) / 100 });
    for (const fr of f.frames) tiles.push({ label: u.kind === "photo" ? `${files.length}` : `${files.length} @${fr.at.toFixed(1)}s`, image: fr.image });
  });

  const grid = gridFor(tiles.length);
  const cell = Math.floor(SHEET / grid);
  const sheets: string[] = [];
  for (let s = 0; s < tiles.length; s += grid * grid) {
    const c = document.createElement("canvas");
    c.width = c.height = SHEET;
    const g = c.getContext("2d")!;
    g.fillStyle = "#000";
    g.fillRect(0, 0, SHEET, SHEET);
    g.textBaseline = "middle";
    const size = Math.max(16, Math.round(cell / 13));
    g.font = `bold ${size}px sans-serif`;
    tiles.slice(s, s + grid * grid).forEach((t, i) => {
      const x = (i % grid) * cell;
      const y = Math.floor(i / grid) * cell;
      const k = Math.min((cell - 4) / t.image.width, (cell - 4) / t.image.height);
      const w = t.image.width * k;
      const h = t.image.height * k;
      g.drawImage(t.image, x + (cell - w) / 2, y + (cell - h) / 2, w, h);
      t.image.width = t.image.height = 0; // phones cap canvas memory: give it back right away
      g.fillStyle = "#ffcb05";
      g.fillRect(x, y, g.measureText(t.label).width + size * 0.7, size * 1.4);
      g.fillStyle = "#000";
      g.fillText(t.label, x + size * 0.35, y + size * 0.75);
    });
    sheets.push(c.toDataURL("image/jpeg", 0.72).split(",")[1]);
    c.width = c.height = 0;
  }
  return { files, sheets, unreadable: uploads.length - files.length };
}
