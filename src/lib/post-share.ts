import "server-only";
import { cookies } from "next/headers";
import { hmacHex, safeEqual } from "./crypto";

/**
 * The key in a private post's share link (?k=…). Anyone holding the link can read the post;
 * without it a private post stays a 404. Signed per post, so it can't be guessed or reused.
 */
export async function postShareKey(secret: string, postId: string): Promise<string> {
  return (await hmacHex(secret, `post-share:${postId}`)).slice(0, 32);
}

export async function isPostShareKey(secret: string, postId: string, key: string | string[] | undefined): Promise<boolean> {
  if (typeof key !== "string" || key.length !== 32) return false;
  return safeEqual(key, await postShareKey(secret, postId));
}

/** Cookie that remembers share keys this browser has opened, so private posts stay readable. */
export const SHARE_COOKIE = "ftcu_pk";
export const SHARE_KEY_RE = /^[0-9a-f]{32}$/;

/** Share keys remembered in this browser. */
export async function rememberedShareKeys(): Promise<string[]> {
  const raw = (await cookies()).get(SHARE_COOKIE)?.value ?? "";
  return raw.split(".").filter((k) => SHARE_KEY_RE.test(k));
}

/** True if the URL key or any remembered key opens this post. */
export async function canOpenWithShareKey(secret: string, postId: string, urlKey: string | string[] | undefined): Promise<boolean> {
  const want = await postShareKey(secret, postId);
  const keys = [...(typeof urlKey === "string" ? [urlKey] : []), ...(await rememberedShareKeys())];
  return keys.some((k) => k.length === want.length && safeEqual(k, want));
}
