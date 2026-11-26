import { NextResponse, type NextRequest } from "next/server";

const SHARE_COOKIE = "ftcu_pk";
const KEY_RE = /^[0-9a-f]{32}$/;

/**
 * Opening a private post's share link (/posts/…?k=…) remembers the key in this browser for a year,
 * so the post opens again later (and shows in Night Reports) without the link.
 * The page itself checks every key against the post; a wrong key here grants nothing.
 */
export function middleware(req: NextRequest) {
  const k = req.nextUrl.searchParams.get("k");
  if (!k || !KEY_RE.test(k)) return NextResponse.next();
  const have = (req.cookies.get(SHARE_COOKIE)?.value ?? "").split(".").filter((x) => KEY_RE.test(x));
  if (have.includes(k)) return NextResponse.next();
  const res = NextResponse.next();
  res.cookies.set(SHARE_COOKIE, [k, ...have].slice(0, 40).join("."), {
    httpOnly: true,
    sameSite: "lax",
    secure: req.nextUrl.protocol === "https:",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return res;
}

export const config = { matcher: "/posts/:slug" };
