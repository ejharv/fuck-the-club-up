import { BEAT, timelineSeconds, type EditPlan, type Segment, type Shot } from "./edit-plan";
import { grabFrames, grabPhoto, once, pool, seek, type EditUpload } from "./edit-media";
import { EditSound } from "./edit-sound";

/**
 * Plays an edit on a canvas and, when asked, records it. The audio clock is the
 * master clock: suspending it freezes the picture, the music and the recording
 * together, which is how the player waits for a video that isn't ready yet.
 */
export const EDIT_W = 720;
export const EDIT_H = 1280;
const FPS = 30;
const FREEZE_AT = 0.45;

const RECORD_TYPES = [
  "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4;codecs=avc1.42E01F,opus",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
];

export const recordType = () =>
  typeof MediaRecorder === "undefined" || !("captureStream" in HTMLCanvasElement.prototype) ? null : (RECORD_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null);

export type Stills = Map<string, HTMLCanvasElement>;

/** Loads a still for every file the plan uses. Files that fail are simply missing from the result. */
export async function loadStills(plan: EditPlan, uploads: EditUpload[], onProgress: (done: number, of: number) => void): Promise<Stills> {
  const byId = new Map(uploads.map((u) => [u.id, u]));
  const inShots = new Set(plan.shots.map((s) => s.id));
  const wanted = [...new Set([...plan.shots.flatMap((s) => (s.id ? [s.id] : [])), ...plan.rest])].flatMap((id) => byId.get(id) ?? []);
  const wallEdge = plan.rest.length > 112 ? 360 : 720;
  const stills: Stills = new Map();
  let done = 0;
  await pool(wanted, 4, async (u) => {
    const edge = inShots.has(u.id) && u.kind === "photo" ? 1280 : wallEdge;
    try {
      stills.set(u.id, u.kind === "photo" ? await grabPhoto(u.src, edge) : (await grabFrames(u.src, 1, edge)).frames[0].image);
    } catch {
      // Deleted since, or a format this browser can't read.
    }
    onProgress(++done, wanted.length);
  });
  return stills;
}

type Deck = { video: HTMLVideoElement; gain: GainNode; seg: number; ready: Promise<boolean> };

const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

export class EditPlayer {
  private stopped = false;
  private wake: (() => void) | null = null;
  private g: CanvasRenderingContext2D;
  private tiny = document.createElement("canvas");
  private display: string;
  private body: string;

  constructor(
    private canvas: HTMLCanvasElement,
    private segs: Segment[],
    private stills: Stills,
    private uploads: Map<string, EditUpload>,
  ) {
    canvas.width = EDIT_W;
    canvas.height = EDIT_H;
    this.g = canvas.getContext("2d")!;
    this.tiny.width = 18;
    this.tiny.height = 32;
    const css = getComputedStyle(document.documentElement);
    this.display = css.getPropertyValue("--font-bowlby").trim() || "Impact";
    this.body = css.getPropertyValue("--font-archivo").trim() || "sans-serif";
  }

  /** The first frame, before anyone presses play. */
  async poster() {
    await this.fonts();
    if (this.segs.length && !this.stopped) this.draw(this.segs[0], 0.3, null);
  }

  stop() {
    this.stopped = true;
    this.wake?.();
  }

  private fonts() {
    return Promise.all([document.fonts.load(`40px ${this.display}`), document.fonts.load(`700 40px ${this.body}`)]).catch(() => {});
  }

  /**
   * Call straight from a tap: phones only allow sound that starts there.
   * Resolves with the recording, or null when not recording or stopped early.
   */
  async play({ record, onTime }: { record: boolean; onTime: (seconds: number) => void }): Promise<Blob | null> {
    const ctx = new AudioContext();
    void ctx.resume();
    const sound = new EditSound(ctx);
    sound.out.connect(ctx.destination);
    // Three decks take turns: one playing, two getting ready.
    const decks: Deck[] = Array.from({ length: 3 }, () => {
      const video = document.createElement("video");
      video.playsInline = true;
      video.preload = "auto";
      const gain = ctx.createGain();
      ctx.createMediaElementSource(video).connect(gain).connect(sound.bus);
      video.load();
      video.play().catch(() => {}); // "taps" the element so it may play with sound later
      return { video, gain, seg: -1, ready: Promise.resolve(false) };
    });

    let recorder: MediaRecorder | null = null;
    let stream: MediaStream | null = null;
    const chunks: Blob[] = [];
    let hold = 0; // reasons to be frozen right now
    const freeze = async () => {
      if (hold++) return;
      if (recorder?.state === "recording") recorder.pause();
      await ctx.suspend();
    };
    const thaw = async () => {
      if (--hold || this.stopped) return;
      await ctx.resume();
      if (recorder?.state === "paused") recorder.resume();
    };
    // Browsers stop drawing hidden tabs, so freeze rather than record a gap.
    let away = false;
    const onVisible = () => {
      if (document.hidden === away) return;
      away = document.hidden;
      const live = decks.find((d) => d.seg === current && !d.video.ended);
      if (away) {
        live?.video.pause();
        void freeze();
      } else {
        void thaw();
        if (live && !frozenShot) live.video.play().catch(() => {});
      }
    };
    let current = -1;
    let frozenShot = false;
    let failed: Error | null = null;

    try {
      await this.fonts();
      this.cue(decks, 0);
      await this.deckFor(decks, 0)?.ready;
      if (this.stopped) return null;

      if (record) {
        const type = recordType();
        if (!type) throw new Error("This browser can't save video. Try Chrome or Safari on a computer.");
        const tap = ctx.createMediaStreamDestination();
        sound.out.connect(tap);
        this.draw(this.segs[0], 0, null);
        stream = this.canvas.captureStream(FPS);
        for (const t of tap.stream.getAudioTracks()) stream.addTrack(t);
        recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 160_000 });
        recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        recorder.onerror = () => {
          failed = new Error("Recording stopped partway. Try again.");
          this.stop();
        };
        recorder.start(1000);
      }

      const t0 = ctx.currentTime + 0.1;
      this.score(sound, t0);
      document.addEventListener("visibilitychange", onVisible);
      onVisible();
      const total = timelineSeconds(this.segs);
      let shownAt = -1;

      while (!this.stopped) {
        const t = ctx.currentTime - t0;
        if (t >= total) break;
        const i = this.segs.findIndex((s) => t < s.at + s.seconds);
        if (i !== current) {
          const last = this.deckFor(decks, current);
          last?.video.pause();
          current = i;
          frozenShot = false;
          this.cue(decks, i);
          const deck = this.deckFor(decks, i);
          if (deck) {
            const late = await Promise.race([deck.ready.then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), 30))]);
            if (late) {
              await freeze();
              await Promise.race([deck.ready, new Promise((r) => setTimeout(r, 8000))]);
              await thaw();
            }
            if (this.stopped) break;
            if (await Promise.race([deck.ready, Promise.resolve(false)])) {
              await deck.video.play().catch(() => {
                deck.video.muted = true;
                return deck.video.play().catch(() => {});
              });
              if (away) deck.video.pause();
            }
          }
        }
        const seg = this.segs[i];
        const into = Math.max(0, Math.min(seg.seconds, t - seg.at));
        const deck = this.deckFor(decks, i);
        if (seg.type === "shot" && seg.shot.effect === "freeze" && into / seg.seconds >= FREEZE_AT && !frozenShot) {
          frozenShot = true;
          deck?.video.pause();
        }
        this.draw(seg, into, deck && deck.video.readyState >= 2 ? deck.video : null);
        if (Math.floor(t * 5) !== shownAt) {
          shownAt = Math.floor(t * 5);
          onTime(Math.max(0, t));
        }
        await this.frame();
      }
    } finally {
      document.removeEventListener("visibilitychange", onVisible);
      for (const d of decks) {
        d.video.pause();
        d.video.removeAttribute("src");
        d.video.load();
      }
      const finished = new Promise<void>((r) => {
        if (!recorder || recorder.state === "inactive") return r();
        recorder.onstop = () => r();
        recorder.stop();
      });
      await finished;
      stream?.getTracks().forEach((t) => t.stop());
      await ctx.close().catch(() => {});
    }
    if (failed) throw failed;
    if (this.stopped || !recorder) return null;
    return new Blob(chunks, { type: recorder.mimeType.split(";")[0] });
  }

  private frame() {
    return new Promise<void>((r) => {
      this.wake = r;
      requestAnimationFrame(() => r());
    });
  }

  private deckFor(decks: Deck[], seg: number) {
    return seg < 0 ? undefined : decks.find((d) => d.seg === seg);
  }

  private videoOf(i: number): { shot: Shot; src: string } | null {
    const seg = this.segs[i];
    if (seg?.type !== "shot" || !seg.shot.id) return null;
    const u = this.uploads.get(seg.shot.id);
    return u?.kind === "video" ? { shot: seg.shot, src: u.src } : null;
  }

  /** Points idle decks at the videos coming up, from segment `i` on. */
  private cue(decks: Deck[], i: number) {
    const soon: number[] = [];
    for (let n = Math.max(0, i); n < this.segs.length && soon.length < decks.length; n++) if (this.videoOf(n)) soon.push(n);
    for (const n of soon) {
      if (this.deckFor(decks, n)) continue;
      const deck = decks.find((d) => !soon.includes(d.seg));
      if (!deck) return;
      const { shot, src } = this.videoOf(n)!;
      const v = deck.video;
      v.pause();
      deck.seg = n;
      deck.gain.gain.value = shot.sound ? 1 : 0;
      deck.ready = (async () => {
        try {
          if (!v.src.endsWith(src)) {
            const loaded = once(v, "loadedmetadata");
            v.src = src;
            await loaded;
          }
          v.playbackRate = shot.speed;
          await seek(v, shot.start);
          if (v.readyState < 3) await once(v, "canplay");
          return true;
        } catch {
          return false; // draw() falls back to the still
        }
      })();
    }
  }

  private score(sound: EditSound, t0: number) {
    for (const seg of this.segs) {
      const at = t0 + seg.at;
      const beat = Math.round(seg.at / BEAT);
      if (seg.type === "shot") {
        const { shot } = seg;
        const hit = shot.effect === "freeze" ? seg.seconds * FREEZE_AT : 0;
        // The record scratch only works if the music actually stops.
        sound.music(shot.music, at, hit || seg.seconds, beat, shot.sound ? 0.3 : 0.8);
        sound.sfx(shot.sfx, at + hit);
      } else {
        sound.music("beat", at, seg.type === "end" ? BEAT : seg.seconds, beat, 0.8);
        if (seg.type === "end") sound.sfx("boom", at);
      }
    }
  }

  // ---- Drawing ------------------------------------------------------------

  private draw(seg: Segment, into: number, video: HTMLVideoElement | null) {
    const g = this.g;
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    if (seg.type === "end") return this.endCard(into);
    if (seg.type === "wall") return this.wall(seg.ids, seg.grid);
    const { shot } = seg;
    if (!shot.id) return this.card(shot.text, into);

    const p = into / seg.seconds;
    const still = this.stills.get(shot.id);
    const source = video ?? still;
    if (!source) return this.card(shot.text || "[footage lost]", into);
    const w = video ? video.videoWidth : still!.width;
    const h = video ? video.videoHeight : still!.height;

    const isFrozen = shot.effect === "freeze" && p >= FREEZE_AT;
    let zoom = video ? 1 : 1 + 0.05 * p;
    let dx = 0;
    let dy = 0;
    if (shot.effect === "zoom") zoom = 1 + 0.3 * p;
    if (shot.effect === "sad") zoom = 1 + 0.18 * p;
    if (shot.effect === "crash_zoom") zoom = 1 + 1.3 * ease((into - Math.min(0.5, seg.seconds * 0.35)) / 0.16);
    if (isFrozen) zoom = 1 + 0.35 * ease((into - seg.seconds * FREEZE_AT) / 0.2);
    if (shot.effect === "shake" || shot.effect === "fried") {
      const amount = shot.effect === "shake" ? 16 : 7;
      zoom = shot.effect === "shake" ? 1.12 : 1.35;
      dx = Math.sin(into * 47) * amount;
      dy = Math.cos(into * 61) * amount;
    }
    this.picture(source, w, h, zoom, shot.focus, dx, dy);

    if (isFrozen || shot.effect === "sad") this.tint("saturation", "#808080", 1);
    if (shot.effect === "fried") {
      this.tint("saturation", "#ff0000", 0.75);
      this.tint("overlay", "#ff8a00", 0.55);
      this.tint("hard-light", "#6b3a00", 0.25);
    }
    if (shot.effect === "flash" && into < 0.35) this.tint("source-over", "#ffffff", 0.85 * (1 - into / 0.35));

    if (shot.text && (shot.effect !== "freeze" || isFrozen)) {
      if (shot.textStyle === "meme") this.meme(shot.text);
      else this.caption(shot.text);
    }
  }

  private tint(mode: GlobalCompositeOperation, color: string, alpha: number) {
    const g = this.g;
    g.save();
    g.globalCompositeOperation = mode;
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.fillRect(0, 0, EDIT_W, EDIT_H);
    g.restore();
  }

  /** Fills the frame for upright media; sits wide media on a blurred copy of itself. */
  private picture(source: CanvasImageSource, w: number, h: number, zoom: number, focus: [number, number], dx: number, dy: number) {
    const g = this.g;
    const upright = w / h < 0.85;
    if (!upright) {
      const t = this.tiny.getContext("2d")!;
      const k = Math.max(this.tiny.width / w, this.tiny.height / h);
      t.drawImage(source, (this.tiny.width - w * k) / 2, (this.tiny.height - h * k) / 2, w * k, h * k);
      g.imageSmoothingQuality = "high";
      g.drawImage(this.tiny, 0, 0, EDIT_W, EDIT_H);
      g.fillStyle = "rgba(12,13,28,0.45)";
      g.fillRect(0, 0, EDIT_W, EDIT_H);
    }
    const scale = (upright ? Math.max(EDIT_W / w, EDIT_H / h) : (EDIT_W / w) * 1.15) * zoom;
    const dw = w * scale;
    const dh = h * scale;
    // Bring the focus toward the middle without showing past the picture's edge.
    const place = (size: number, frame: number, f: number) => (size <= frame ? (frame - size) / 2 : Math.min(0, Math.max(frame - size, frame / 2 - f * size)));
    g.drawImage(source, place(dw, EDIT_W, focus[0]) + dx, place(dh, EDIT_H, focus[1]) + dy, dw, dh);
  }

  private wall(ids: string[], grid: number) {
    const g = this.g;
    g.fillStyle = "#0c0d1c";
    g.fillRect(0, 0, EDIT_W, EDIT_H);
    const n = ids.length === 1 ? 1 : grid;
    const rows = Math.ceil(ids.length / n);
    const cw = EDIT_W / n;
    const ch = EDIT_H / rows;
    ids.forEach((id, i) => {
      const s = this.stills.get(id);
      if (!s) return;
      const k = Math.max(cw / s.width, ch / s.height);
      const sw = cw / k;
      const sh = ch / k;
      g.drawImage(s, (s.width - sw) / 2, (s.height - sh) / 2, sw, sh, (i % n) * cw, Math.floor(i / n) * ch, cw - (n > 1 ? 3 : 0), ch - (rows > 1 ? 3 : 0));
    });
  }

  /** Largest size at which the text fits the box, with its lines. */
  private fit(text: string, font: (px: number) => string, max: number, width: number, maxLines: number) {
    const g = this.g;
    for (let px = max; ; px -= 4) {
      g.font = font(px);
      const lines: string[] = [];
      for (const word of text.split(" ")) {
        const joined = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
        if (lines.length && g.measureText(joined).width <= width) lines[lines.length - 1] = joined;
        else lines.push(word);
      }
      if (px <= 24 || (lines.length <= maxLines && lines.every((l) => g.measureText(l).width <= width))) return { px, lines };
    }
  }

  private strip(y: number) {
    for (let x = 0, i = 0; x < EDIT_W; x += 80, i++) {
      this.g.fillStyle = i % 2 ? "#ff3d8b" : "#ffcb05";
      this.g.fillRect(x, y, 56, 12);
    }
  }

  private card(text: string, into: number) {
    const g = this.g;
    g.fillStyle = "#0c0d1c";
    g.fillRect(0, 0, EDIT_W, EDIT_H);
    this.strip(150);
    this.strip(EDIT_H - 162);
    const { px, lines } = this.fit(text.toUpperCase(), (s) => `${s}px ${this.display}`, 120, EDIT_W - 90, 7);
    const pop = 0.92 + 0.08 * ease(into / 0.15);
    g.save();
    g.translate(EDIT_W / 2, EDIT_H / 2);
    g.scale(pop, pop);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = "#ffcb05";
    lines.forEach((l, i) => g.fillText(l, 0, (i - (lines.length - 1) / 2) * px * 1.05));
    g.restore();
  }

  private meme(text: string) {
    const g = this.g;
    const { px, lines } = this.fit(text.toUpperCase(), (s) => `${s}px ${this.display}`, 84, EDIT_W - 70, 4);
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.lineJoin = "round";
    g.lineWidth = px / 5;
    g.strokeStyle = "#000";
    g.fillStyle = "#fff";
    lines.forEach((l, i) => {
      const y = EDIT_H - 190 - (lines.length - 1 - i) * px * 1.08;
      g.strokeText(l, EDIT_W / 2, y);
      g.fillText(l, EDIT_W / 2, y);
    });
  }

  private caption(text: string) {
    const g = this.g;
    const { px, lines } = this.fit(text, (s) => `700 ${s}px ${this.body}`, 46, EDIT_W - 150, 4);
    const w = Math.max(...lines.map((l) => g.measureText(l).width)) + 48;
    const h = lines.length * px * 1.22 + 30;
    g.fillStyle = "#fff";
    g.beginPath();
    g.roundRect((EDIT_W - w) / 2, 170, w, h, 16);
    g.fill();
    g.fillStyle = "#0c0d1c";
    g.textAlign = "center";
    g.textBaseline = "middle";
    lines.forEach((l, i) => g.fillText(l, EDIT_W / 2, 170 + 15 + (i + 0.5) * px * 1.22 + 2));
  }

  private endCard(into: number) {
    this.card("Fuck the club up", into);
    const g = this.g;
    g.font = `700 32px ${this.body}`;
    g.fillStyle = "#f2eee4";
    g.textAlign = "center";
    g.fillText("Nobody drives. Water between rounds.", EDIT_W / 2, EDIT_H - 240);
  }
}
