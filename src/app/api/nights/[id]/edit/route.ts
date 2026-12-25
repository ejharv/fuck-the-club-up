import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NextResponse } from "next/server";
import { BedrockError } from "@/lib/bedrock";
import type { EditPlan } from "@/lib/edit-plan";
import { EDIT_LIMITS, buildEditPrompt, writeEdit, type EditSource } from "@/lib/edit-writer";
import { cf } from "@/lib/env";
import { nightRole } from "@/lib/hosting";
import { uploadShortId } from "@/lib/inline-media";
import { getNight } from "@/lib/nights";

const LOCK_MS = 5 * 60 * 1000;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/**
 * A host asks for an edit. Their browser sends contact sheets of the night's
 * files (the Worker can't decode video) and gets back a shot list to play.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  if (!(await nightRole(id))) return bad("Only admins and this night's hosts can do that.", 403);
  const env = await cf();
  const night = await getNight(id);
  if (!night) return bad("That night doesn't exist.", 404);
  if (night.edit_generations >= EDIT_LIMITS.perNight) return bad(`That's all ${EDIT_LIMITS.perNight} edits for this night.`, 429);

  const body = (await req.json().catch(() => null)) as { files?: unknown; sheets?: unknown; request?: unknown } | null;
  const sheets = Array.isArray(body?.sheets) ? body.sheets : [];
  const sent = Array.isArray(body?.files) ? body.files : [];
  if (
    !sheets.length ||
    sheets.length > EDIT_LIMITS.sheets ||
    !sheets.every((s): s is string => typeof s === "string" && s.length < EDIT_LIMITS.sheetChars && s.startsWith("/9j/")) ||
    !sent.length ||
    sent.length > EDIT_LIMITS.files
  ) {
    return bad("Those previews didn't come through right. Reload and try again.");
  }

  // The browser only says which file each number is; everything else comes from D1.
  const { results: rows } = await env.DB.prepare(
    "SELECT r2_key, kind, nickname, caption FROM night_uploads WHERE night_id = ? AND uploaded = 1 AND decision != 'toss' AND is_edit = 0 AND kind IN ('photo', 'video')",
  )
    .bind(id)
    .all<{ r2_key: string; kind: "photo" | "video"; nickname: string | null; caption: string | null }>();
  const byId = new Map(rows.map((r) => [uploadShortId(r.r2_key), r]));
  const files: EditSource[] = [];
  for (const f of sent as Array<{ id?: unknown; duration?: unknown } | null>) {
    const row = typeof f?.id === "string" ? byId.get(f.id) : undefined;
    if (!row) return bad("The album changed while that was loading. Reload and try again.", 409);
    const duration = row.kind === "video" && typeof f?.duration === "number" && Number.isFinite(f.duration) ? Math.max(0, f.duration) : 0;
    files.push({ id: f!.id as string, kind: row.kind, duration, nickname: row.nickname, caption: row.caption });
  }

  const [{ results: accounts }, last] = await Promise.all([
    env.DB.prepare("SELECT nickname, body FROM night_accounts WHERE night_id = ? ORDER BY updated_at").bind(id).all<{ nickname: string; body: string }>(),
    env.DB.prepare("SELECT version, plan FROM night_edits WHERE night_id = ? ORDER BY version DESC LIMIT 1").bind(id).first<{ version: number; plan: string }>(),
  ]);

  // Take the lock (stale after 5 minutes in case a request died). A request that died never gave
  // its turn back, so taking over its lock doesn't use up another one.
  const stale = new Date(Date.now() - LOCK_MS).toISOString();
  const lock = await env.DB.prepare(
    "UPDATE nights SET edit_generations = edit_generations + (edit_since IS NULL), edit_since = ? WHERE id = ? AND (edit_since IS NULL OR edit_since < ?)",
  )
    .bind(new Date().toISOString(), id, stale)
    .run();
  if (!lock.meta.changes) return bad("An edit is already being cut, or the last one got cut off. Try again in 5 minutes.", 409);

  const cut = async (): Promise<{ plan: EditPlan; version: number } | { error: string }> => {
    let succeeded = false;
    try {
      const prompt = buildEditPrompt({
        nightName: night.name,
        files,
        accounts,
        previous: last ? (JSON.parse(last.plan) as EditPlan) : null,
        request: typeof body?.request === "string" ? body.request.trim() : "",
      });
      const plan = await writeEdit(env, prompt, sheets, files);
      if (!plan.shots.length) return { error: "The edit came back empty. Try again." };
      const version = (last?.version ?? 0) + 1;
      await env.DB.prepare("INSERT INTO night_edits (night_id, version, plan, created_at) VALUES (?, ?, ?, ?)")
        .bind(id, version, JSON.stringify(plan), new Date().toISOString())
        .run();
      succeeded = true;
      return { plan, version };
    } catch (e) {
      if (e instanceof BedrockError) return { error: e.message };
      console.error("edit failed", e);
      return { error: "Couldn't cut the edit. Try again." };
    } finally {
      // Release the lock; a failed call doesn't use up one of the night's edits.
      await env.DB.prepare(`UPDATE nights SET edit_since = NULL${succeeded ? "" : ", edit_generations = MAX(edit_generations - 1, 0)"} WHERE id = ?`)
        .bind(id)
        .run();
    }
  };

  // The model takes a minute or two, and phones drop a connection that stays silent that long. Send a
  // space every few seconds (JSON ignores it), then the answer. Errors past here are in the body.
  const work = cut();
  (await getCloudflareContext({ async: true })).ctx.waitUntil(work);
  const enc = new TextEncoder();
  let beat: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    async start(out) {
      const send = (s: string) => {
        try {
          out.enqueue(enc.encode(s));
        } catch {
          clearInterval(beat); // they left
        }
      };
      send(" ");
      beat = setInterval(() => send(" "), 8000);
      const result = await work.catch(() => ({ error: "Couldn't cut the edit. Try again." }));
      clearInterval(beat);
      send(JSON.stringify(result));
      try {
        out.close();
      } catch {
        // already closed
      }
    },
    cancel: () => clearInterval(beat),
  });
  return new Response(stream, { headers: { "content-type": "application/json", "cache-control": "no-store, no-transform" } });
}
