import "server-only";
import { canReadPrivatePost } from "./db";
import { listAlbum, type NightUpload } from "./nights";
import { hasAttendeeKey } from "./post-share";

/**
 * People from the night: crew, a device that RSVP'd / told its story / uploaded, or a browser the
 * party link sent here (attendee key). People who only got a share link aren't attendees.
 */
export async function isPostAttendee(env: CloudflareEnv, post: { id: string; share_epoch?: number }, isMember: boolean, device: string | null): Promise<boolean> {
  if (isMember) return true;
  if (await hasAttendeeKey(env.AUTH_SECRET, post.id, post.share_epoch ?? 0)) return true;
  return canReadPrivatePost(post.id, false, device);
}

/** The night's whole album (everything uploaded and not tossed), for the post this night became. */
export async function albumForPost(env: CloudflareEnv, postId: string): Promise<{ nightId: string; items: NightUpload[] } | null> {
  // "Hide shared album" on the night hides it here too.
  const night = await env.DB.prepare("SELECT id FROM nights WHERE post_id = ? AND album_open = 1").bind(postId).first<{ id: string }>();
  if (!night) return null;
  const items = (await listAlbum(night.id)).filter((u) => u.decision !== "toss");
  return { nightId: night.id, items };
}
