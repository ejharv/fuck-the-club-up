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

/** True if the URL key or any remembered key (share or attendee) opens this post. */
export async function canOpenWithShareKey(secret: string, postId: string, urlKey: string | string[] | undefined): Promise<boolean> {
  const wants = [await postShareKey(secret, postId), await postAttendeeKey(secret, postId)];
  const keys = [...(typeof urlKey === "string" ? [urlKey] : []), ...(await rememberedShareKeys())];
  return keys.some((k) => wants.some((w) => k.length === w.length && safeEqual(k, w)));
}

/**
 * The attendee key: what the party link hands people from that night when it sends them to the
 * post (?a=…). Remembered like a share key, but it also unlocks the night's album on the post.
 * Never put in a share link.
 */
export async function postAttendeeKey(secret: string, postId: string): Promise<string> {
  return (await hmacHex(secret, `post-attendee:${postId}`)).slice(0, 32);
}

/** True if this browser has been sent here by the night's party link. */
export async function hasAttendeeKey(secret: string, postId: string): Promise<boolean> {
  const want = await postAttendeeKey(secret, postId);
  return (await rememberedShareKeys()).some((k) => safeEqual(k, want));
}
