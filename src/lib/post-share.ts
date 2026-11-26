import "server-only";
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
