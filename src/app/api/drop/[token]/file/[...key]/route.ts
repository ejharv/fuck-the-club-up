import { closedResponse, dropContext } from "@/lib/drop-context";
import { serveObject } from "@/lib/serve-r2";

/**
 * The shared album: anyone holding the link can view and download, while the admin keeps the album open.
 * With the album closed, a guest can still load their own uploads (for the photo picker in their story).
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string; key: string[] }> }) {
  const { token, key: parts } = await params;
  const ctx = await dropContext(token);
  if (!ctx || !ctx.allowed) return closedResponse();
  const key = parts.join("/");
  if (!key.startsWith(`nights/${ctx.night.id}/`) || key.includes("..")) return closedResponse();
  const own = !ctx.night.album_open;
  if (own && !ctx.device) return closedResponse();
  const row = await ctx.env.DB.prepare(
    // After the drop, tossed files (and takedowns) stay out, same as the album on the post.
    `SELECT 1 FROM night_uploads WHERE r2_key = ? AND night_id = ? AND uploaded = 1${own ? " AND device_id = ?" : ""}${ctx.night.status === "dropped" ? " AND decision != 'toss'" : ""}`,
  )
    .bind(...(own ? [key, ctx.night.id, ctx.device] : [key, ctx.night.id]))
    .first();
  if (!row) return closedResponse();
  const download = new URL(req.url).searchParams.get("dl") === "1";
  return serveObject(ctx.env.INBOX, key, req, { download, filename: `ftcu-${key.split("/").pop()}` });
}
