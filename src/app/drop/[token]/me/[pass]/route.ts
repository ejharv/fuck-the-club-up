import { NextResponse } from "next/server";
import { dropContext } from "@/lib/drop-context";
import { DEVICE_COOKIE, VERIFIED_TTL_MS, verifiedCookieName, checkMePass, nightByToken, rateLimited, signVerified } from "@/lib/nights";
import { cf } from "@/lib/env";

/** A guest's personal link: signs this browser in as them, then opens the invite. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string; pass: string }> }) {
  const { token, pass } = await params;
  const ctx = await dropContext(token);
  if (!ctx) {
    // Dropped with the album closed: the party link still leads to the post, so sign this browser in
    // as the guest and send it there (the party page redirects to the post). Otherwise show the closed page.
    const night = await nightByToken(token);
    const env = await cf();
    const device = night?.status === "dropped" && night.post_id ? await checkMePass(env.AUTH_SECRET, night.id, pass) : null;
    const res = NextResponse.redirect(new URL(`/drop/${token}`, req.url), 303);
    res.headers.set("cache-control", "no-store");
    res.headers.set("referrer-policy", "no-referrer");
    if (device) res.cookies.set(DEVICE_COOKIE, device, { httpOnly: true, sameSite: "lax", secure: new URL(req.url).protocol === "https:", path: "/", maxAge: 60 * 60 * 24 * 365 });
    return res;
  }
  if (await rateLimited(ctx.env, `me:${await ctx.ipHash()}`)) return new NextResponse("Slow down a sec and try again.", { status: 429 });
  const device = await checkMePass(ctx.env.AUTH_SECRET, ctx.night.id, pass);
  const known = device
    ? await ctx.env.DB.prepare(
        "SELECT 1 FROM night_rsvps WHERE night_id = ?1 AND device_id = ?2 UNION ALL SELECT 1 FROM night_accounts WHERE night_id = ?1 AND device_id = ?2 LIMIT 1",
      )
        .bind(ctx.night.id, device)
        .first()
    : null;
  const url = new URL(`/drop/${token}${known ? "#rsvp" : ""}`, req.url);
  const res = NextResponse.redirect(url, 303);
  res.headers.set("cache-control", "no-store");
  res.headers.set("referrer-policy", "no-referrer");
  if (!device || !known) return res;
  const secure = url.protocol === "https:";
  res.cookies.set(DEVICE_COOKIE, device, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 60 * 60 * 24 * 365 });
  res.cookies.set(verifiedCookieName(ctx.night.id), await signVerified(ctx.env.AUTH_SECRET, ctx.night.id, device), {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: VERIFIED_TTL_MS / 1000,
  });
  return res;
}
