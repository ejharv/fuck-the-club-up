import { NextResponse, type NextRequest } from "next/server";

const SHARE_COOKIE = "ftcu_pk";
const KEY_RE = /^[0-9a-f]{32}$/;

const remember = (res: NextResponse, req: NextRequest, key: string) => {
  const have = (req.cookies.get(SHARE_COOKIE)?.value ?? "").split(".").filter((x) => KEY_RE.test(x));
  if (have.includes(key)) return res;
  res.cookies.set(SHARE_COOKIE, [key, ...have].slice(0, 40).join("."), {
    httpOnly: true,
    sameSite: "lax",
    secure: req.nextUrl.protocol === "https:",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return res;
};

/**
 * Remembers post keys in this browser for a year, so a private post opens again later (and shows in
 * Night Reports) without the link. The page checks every key against the post; a wrong key grants nothing.
 * - ?k= share link: kept in the URL, so link previews still get the title.
 * - ?a= attendee key from the party link: remembered, then dropped from the address bar so it isn't
 *   copied into a share by accident.
 */
export function middleware(req: NextRequest) {
  const a = req.nextUrl.searchParams.get("a");
  if (a && KEY_RE.test(a)) {
    const clean = req.nextUrl.clone();
    clean.searchParams.delete("a");
    return remember(NextResponse.redirect(clean), req, a);
  }
  const k = req.nextUrl.searchParams.get("k");
  if (!k || !KEY_RE.test(k)) return NextResponse.next();
  return remember(NextResponse.next(), req, k);
}

export const config = { matcher: "/posts/:slug" };
