import { NextResponse } from "next/server";
import { getPost } from "@/lib/db";
import { cf } from "@/lib/env";
import { deviceId } from "@/lib/nights";
import { isPostAttendee } from "@/lib/post-album";
import { serveObject } from "@/lib/serve-r2";
import { currentMember } from "@/lib/session";

export const dynamic = "force-dynamic";

const gone = () => new NextResponse("Not found", { status: 404, headers: { "cache-control": "no-store" } });

/** A file from the night's album, for people who were there (see isPostAttendee). */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string; key: string[] }> }) {
  const { slug, key: parts } = await params;
  const found = await getPost(slug);
  if (!found) return gone();
  const env = await cf();
  const [member, device] = await Promise.all([currentMember(), deviceId()]);
  if (!(await isPostAttendee(env, found.post.id, Boolean(member), device))) return gone();
  const key = parts.join("/");
  const night = await env.DB.prepare("SELECT id FROM nights WHERE post_id = ? AND album_open = 1").bind(found.post.id).first<{ id: string }>();
  if (!night || !key.startsWith(`nights/${night.id}/`) || key.includes("..")) return gone();
  const row = await env.DB.prepare("SELECT 1 FROM night_uploads WHERE r2_key = ? AND night_id = ? AND uploaded = 1 AND decision != 'toss'")
    .bind(key, night.id)
    .first();
  if (!row) return gone();
  const download = new URL(req.url).searchParams.get("dl") === "1";
  return serveObject(env.INBOX, key, req, { download, filename: `ftcu-${key.split("/").pop()}` });
}
