/**
 * The shot list for a night's edit. Shared by the server (which checks what the
 * model wrote) and the browser (which plays and records it).
 */

/** Everything lands on this grid: one beat at 160 BPM. Also keeps cuts under three a second. */
export const BEAT = 0.375;

export const EFFECTS = ["none", "zoom", "crash_zoom", "shake", "freeze", "sad", "fried", "flash"] as const;
export const MUSIC = ["beat", "elevator", "suspense", "none"] as const;
export const SFX = ["none", "airhorn", "boom", "scratch", "ding", "crickets", "trombone", "drumroll", "whoosh", "buzzer"] as const;
export const TEXT_STYLES = ["caption", "meme"] as const;

export type Effect = (typeof EFFECTS)[number];
export type Music = (typeof MUSIC)[number];
export type Sfx = (typeof SFX)[number];

export type Shot = {
  /** Short id of the upload, or null for a full-screen text card. */
  id: string | null;
  start: number;
  seconds: number;
  speed: number;
  effect: Effect;
  /** Where the joke is in the frame, 0 to 1 from the top left. */
  focus: [number, number];
  text: string;
  textStyle: (typeof TEXT_STYLES)[number];
  music: Music;
  sfx: Sfx;
  /** Play the clip's own sound. */
  sound: boolean;
};

export type EditPlan = {
  title: string;
  shots: Shot[];
  /** Files that didn't get a shot: they all go in the camera-roll montage. */
  rest: string[];
  /** Files left out on purpose, with why. */
  held: Array<{ id: string; why: string }>;
};

export type EditFile = { id: string; kind: "photo" | "video"; duration: number };

export const MAX_SHOTS = 45;
const MAX_SECONDS = 75;

const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const pick = <T extends string>(v: unknown, from: readonly T[], fallback: T): T => (from.includes(v as T) ? (v as T) : fallback);
const line = (v: unknown, max: number) => {
  if (typeof v !== "string") return "";
  const s = v.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};
const onGrid = (s: number) => Math.max(1, Math.round(s / BEAT)) * BEAT;

/**
 * Turns the model's answer (files as 1-based numbers) into a plan that's safe
 * to play: real files only, times inside the clip, every file accounted for.
 */
export function cleanPlan(raw: unknown, files: EditFile[]): EditPlan {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const byNumber = (n: unknown) => (typeof n === "number" && Number.isInteger(n) ? files[n - 1] : undefined);

  const held = new Map<string, string>();
  for (const h of Array.isArray(r.leave_out) ? r.leave_out : []) {
    const f = byNumber(h?.file);
    if (f) held.set(f.id, line(h.why, 120) || "Left out");
  }

  const shots: Shot[] = [];
  let total = 0;
  for (const s of Array.isArray(r.shots) ? r.shots : []) {
    if (shots.length >= MAX_SHOTS || total >= MAX_SECONDS) break;
    if (!s || typeof s !== "object") continue;
    const text = line(s.text, 90);
    const card = s.file === 0;
    const file = card ? undefined : byNumber(s.file);
    if (card ? !text : !file || held.has(file.id)) continue;

    let seconds = onGrid(num(s.seconds, 2 * BEAT, 6, 1.5));
    const speed = num(s.speed, 0.5, 2, 1);
    let start = 0;
    if (file?.kind === "video" && file.duration > 0) {
      // Never run past the end of the clip: shorten the shot first, then start earlier.
      const longest = Math.floor(file.duration / speed / BEAT) * BEAT;
      seconds = Math.max(BEAT, Math.min(seconds, longest));
      start = Math.max(0, Math.min(num(s.start, 0, file.duration, 0), file.duration - seconds * speed));
    }
    shots.push({
      id: file?.id ?? null,
      start: Math.round(start * 100) / 100,
      seconds,
      speed: file?.kind === "video" ? speed : 1,
      effect: pick(s.effect, EFFECTS, "none"),
      focus: [num(s.focus_x, 0, 1, 0.5), num(s.focus_y, 0, 1, 0.45)],
      text,
      textStyle: pick(s.text_style, TEXT_STYLES, "caption"),
      music: pick(s.music, MUSIC, "beat"),
      sfx: pick(s.sfx, SFX, "none"),
      sound: file?.kind === "video" && s.sound === true,
    });
    total += seconds;
  }

  const used = new Set(shots.map((s) => s.id));
  return {
    title: line(r.title, 80) || "The edit",
    shots,
    rest: files.filter((f) => !used.has(f.id) && !held.has(f.id)).map((f) => f.id),
    held: [...held].map(([id, why]) => ({ id, why })),
  };
}

export type Segment = { at: number; seconds: number } & (
  | { type: "shot"; shot: Shot }
  | { type: "wall"; ids: string[]; grid: number; first: boolean }
  | { type: "end" }
);

const WALL_FRAMES = 28;

/** Lays the plan out in time, leaving out files that are gone, tossed or won't play. */
export function buildTimeline(plan: EditPlan, usable: Set<string>): Segment[] {
  const segs: Segment[] = [];
  let at = 0;
  const push = (seconds: number, seg: { type: "shot"; shot: Shot } | { type: "wall"; ids: string[]; grid: number; first: boolean } | { type: "end" }) => {
    segs.push({ ...seg, at, seconds });
    at += seconds;
  };
  const shots = plan.shots.filter((s) => s.id === null || usable.has(s.id));
  // The montage goes before the last shot, so the edit still ends on its closer.
  const closer = shots.length > 1 ? shots.pop() : undefined;
  for (const shot of shots) push(shot.seconds, { type: "shot", shot });

  const rest = plan.rest.filter((id) => usable.has(id));
  if (rest.length) {
    const grid = [1, 2, 3, 4].find((g) => Math.ceil(rest.length / (g * g)) <= WALL_FRAMES) ?? 5;
    for (let i = 0; i < rest.length; i += grid * grid) {
      push(BEAT, { type: "wall", ids: rest.slice(i, i + grid * grid), grid, first: i === 0 });
    }
  }
  if (closer) push(closer.seconds, { type: "shot", shot: closer });
  if (segs.length) push(5 * BEAT, { type: "end" });
  return segs;
}

export const timelineSeconds = (segs: Segment[]) => (segs.length ? segs[segs.length - 1].at + segs[segs.length - 1].seconds : 0);
