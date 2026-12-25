import { NextResponse } from "next/server";
import { GUEST_MAX_BYTES } from "@/lib/drop";
import { cf } from "@/lib/env";
import { nightRole } from "@/lib/hosting";
import { localUploadsEnabled } from "@/lib/r2-presign";

/** Dev-only upload path for a finished edit (ALLOW_LOCAL_UPLOADS=1 and no R2 keys). */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string; key: string[] }> }) {
  const { id, key: parts } = await params;
  const env = await cf();
  if (!localUploadsEnabled(env)) return new NextResponse(null, { status: 404 });
  if (!(await nightRole(id))) return new NextResponse(null, { status: 403 });
  const key = parts.join("/");
  const row = await env.DB.prepare("SELECT content_type FROM night_uploads WHERE r2_key = ? AND night_id = ? AND is_edit = 1 AND uploaded = 0")
    .bind(key, id)
    .first<{ content_type: string }>();
  if (!row || req.headers.get("content-type") !== row.content_type) return new NextResponse(null, { status: 403 });
  const data = await req.arrayBuffer();
  if (data.byteLength > GUEST_MAX_BYTES.video) return new NextResponse(null, { status: 413 });
  await env.INBOX.put(key, data, { httpMetadata: { contentType: row.content_type } });
  return new NextResponse(null, { status: 200 });
}
