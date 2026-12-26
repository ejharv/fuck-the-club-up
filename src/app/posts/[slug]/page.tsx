import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteMedia, deletePost, resetShareLinks } from "@/app/actions";
import { StoryBody } from "@/components/StoryBody";
import { MEDIA_RE } from "@/lib/inline-media";
import { PlaceholderBadge } from "@/components/PostCard";
import { Wristband } from "@/components/Wristband";
import { canReadPrivatePost, getPost, type MediaRow } from "@/lib/db";
import { deviceId } from "@/lib/nights";
import { toEmbed } from "@/lib/embeds";
import { cf } from "@/lib/env";
import { mediaUrl } from "@/lib/media-url";
import { postSongs, postVenues } from "@/lib/collections";
import { sectionBySlug } from "@/lib/sections";
import { spotifySearch } from "@/lib/tracks";
import { placeAnchor } from "@/lib/venues";
import { currentMember, signedInEmail } from "@/lib/session";
import { canEditPost, hostsPostNight } from "@/lib/hosting";
import { canOpenWithShareKey, postShareKey } from "@/lib/post-share";
import { requestOrigin } from "@/lib/origin";
import { ShareButton } from "@/components/ShareButton";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { HostCallout } from "@/components/HostCallout";
import { SaveToPhotos } from "@/components/SaveToPhotos";
import { albumForPost, isPostAttendee } from "@/lib/post-album";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ k?: string | string[] }> };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const found = await getPost((await params).slug);
  if (!found) return {};
  const env = await cf();
  const { post } = found;
  // Private write-ups don't leak their title or photos into link previews or search.
  if (post.private) {
    // A share link (?k=) gets the real title in its link preview; never indexed, never anywhere else.
    if (!(await canOpenWithShareKey(env.AUTH_SECRET, post.id, post.share_epoch ?? 0, (await searchParams).k))) return { title: "A private night", robots: { index: false, follow: false } };
    return { title: post.title, description: post.dek ?? undefined, robots: { index: false, follow: false }, referrer: "no-referrer" };
  }
  return {
    title: post.title,
    description: post.dek ?? undefined,
    alternates: { canonical: `/posts/${post.slug}` },
    openGraph: post.cover_key ? { images: [mediaUrl(post.cover_key, env.MEDIA_PUBLIC_URL)] } : undefined,
  };
}

function RemoveMedia({ id }: { id: string }) {
  return (
    <form action={deleteMedia}>
      <input type="hidden" name="mediaId" value={id} />
      <ConfirmSubmit message="Remove this from the post? It can't be undone." className="mono tap -ml-2 text-dim underline underline-offset-4 hover:text-pink">Remove this</ConfirmSubmit>
    </form>
  );
}

function MediaBlock({ item, base, canEdit, wide }: { item: MediaRow; base: string | undefined; canEdit: boolean; wide?: boolean }) {
  const caption = (
    <>
      {item.caption && <figcaption className="mt-1.5 text-sm leading-snug text-dim">{item.caption}</figcaption>}
      {canEdit && <RemoveMedia id={item.id} />}
    </>
  );
  if (item.kind === "embed" && item.url) {
    const embed = toEmbed(item.url);
    if (!embed) return null;
    return (
      <figure className="col-span-2">
        <iframe
          src={embed.src}
          title={item.caption ?? `${embed.provider} embed`}
          loading="lazy"
          allow="autoplay; clipboard-write; encrypted-media; picture-in-picture"
          sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
          className={`w-full rounded-md border-0 bg-night-2 ${embed.provider === "youtube" ? "aspect-video" : embed.tall ? "h-[380px]" : "h-[152px]"}`}
        />
        {caption}
      </figure>
    );
  }
  if (!item.r2_key) return null;
  const src = mediaUrl(item.r2_key, base);
  if (item.kind === "video") {
    return (
      <figure className="col-span-2">
        <video src={src} controls playsInline preload="metadata" className="w-full rounded-md bg-black" />
        <SaveToPhotos src={mediaUrl(item.r2_key, undefined)} kind="video" label={`Save video${item.caption ? `: ${item.caption}` : ""}`} />
        {caption}
      </figure>
    );
  }
  if (item.kind === "audio") {
    return (
      <figure className="col-span-2 rounded-md border border-line bg-night-2 p-4">
        <p className="mono mb-3 text-maize">{item.caption ?? "Track from the night"}</p>
        <audio src={src} controls preload="none" className="w-full" />
        {canEdit && <RemoveMedia id={item.id} />}
      </figure>
    );
  }
  return (
    <figure className={`min-w-0 ${wide ? "col-span-2" : ""}`}>
      <a href={src} target="_blank" rel="noopener" className="group block overflow-hidden rounded-md bg-night-2" aria-label={`Open full photo${item.caption ? `: ${item.caption}` : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={item.caption ?? "Photo from the night"}
          loading="lazy"
          className={`w-full object-cover transition-transform duration-300 motion-safe:group-hover:scale-[1.02] ${wide ? "aspect-[3/2] sm:aspect-video" : "aspect-square"}`}
        />
      </a>
      {caption}
    </figure>
  );
}

export default async function PostPage({ params, searchParams }: Props) {
  const found = await getPost((await params).slug);
  if (!found) notFound();
  const { post, media } = found;
  const [env, member, venues, songs] = await Promise.all([cf(), currentMember(), postVenues(found.post.id), postSongs(found.post.id)]);
  // Private write-ups: crew, people from that night, or anyone with a share link. Everyone else gets a plain 404.
  const device = await deviceId();
  if (
    post.private &&
    !(await canOpenWithShareKey(env.AUTH_SECRET, post.id, post.share_epoch ?? 0, (await searchParams).k)) &&
    !(await canReadPrivatePost(post.id, Boolean(member), device)) &&
    // The night's hosts, crew or not, can always read their own night's post.
    !(await hostsPostNight(await signedInEmail(), post.id))
  )
    notFound();
  // The night's full album sits at the bottom for people who were there, not for people who were just sent the post.
  const album = (await isPostAttendee(env, post, Boolean(member), device)) ? await albumForPost(env, post.id) : null;
  const shareUrl = `${await requestOrigin()}/posts/${post.slug}${post.private ? `?k=${await postShareKey(env.AUTH_SECRET, post.id, post.share_epoch ?? 0)}` : ""}`;
  const section = sectionBySlug(post.section);
  const canEdit = await canEditPost(member, post);
  // Photos sit in a 2-up grid; with an odd count the first one runs full width so nothing is left hanging.
  // Photos placed in the story render inline; the gallery shows the rest.
  const placed = new Set([...post.body.matchAll(new RegExp(MEDIA_RE.source, "g"))].map((m) => m[1].toLowerCase()));
  const inline = Object.fromEntries(
    media
      .filter((m) => placed.has(m.id) && m.r2_key && (m.kind === "photo" || m.kind === "video"))
      .map((m) => [m.id, { src: mediaUrl(m.r2_key!, env.MEDIA_PUBLIC_URL), kind: m.kind, caption: m.caption, saveSrc: mediaUrl(m.r2_key!, undefined) }]),
  );
  const gallery = media.filter((m) => !inline[m.id]);
  const photos = gallery.filter((m) => m.kind === "photo" && m.r2_key);
  const loneLeadPhoto = photos.length % 2 === 1 ? photos[0].id : null;

  return (
    <article className="mx-auto max-w-6xl px-4 pt-8 sm:px-6 sm:pt-12">
      {post.placeholder ? (
        <p className="mb-8 max-w-[65ch] rounded-md border border-pink/60 bg-pink/10 p-4">
          <PlaceholderBadge /> <span className="ml-2">This is a stand-in until it gets rewritten in the crew&apos;s own voice.</span>
        </p>
      ) : null}
      <p className="mono -my-3">
        <Link href={`/section/${post.section}`} className="tap -ml-2 text-maize hover:text-ink">
          {section?.name ?? post.section}
        </Link>
      </p>
      <h1 className="display mt-3 max-w-5xl text-[clamp(2.5rem,11.5vw,6.5rem)] sm:mt-4 md:text-[clamp(3.5rem,8vw,6.5rem)]">{post.title}</h1>
      {post.dek && <p className="mt-4 max-w-[55ch] text-xl leading-snug sm:mt-6 sm:text-2xl">{post.dek}</p>}
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <ShareButton url={shareUrl} title={post.title} text={post.dek} />
        {post.private ? <p className="text-sm text-dim">Private post: anyone you send this link to can read it.</p> : null}
      </div>
      {post.private && canEdit ? (
        <form action={resetShareLinks} className="mt-1">
          <input type="hidden" name="id" value={post.id} />
          <ConfirmSubmit
            message="Stop every share link sent so far? People who only got a shared link lose access. People from the night still get in through the party link."
            className="mono tap -ml-2 text-dim underline underline-offset-4 hover:text-pink"
          >
            Reset share links
          </ConfirmSubmit>
        </form>
      ) : null}
      {canEdit && (
        <p className="mt-2">
          <Link href={`/posts/${post.slug}/edit`} className="mono tap -ml-2 text-maize underline underline-offset-4 hover:text-ink">
            Edit post
          </Link>
        </p>
      )}

      <div className="mt-6 max-w-4xl sm:mt-8">
        <Wristband postedAt={post.published_at} nightOf={post.night_of} night={post.night} damage={post.damage} rideHome={post.ride_home} />
      </div>

      <div className="mt-10">
        <StoryBody body={post.body} re={MEDIA_RE} items={inline} />
      </div>

      {(venues.length > 0 || songs.length > 0) && (
        <div className="mt-14 grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-8 sm:grid-cols-2">
          {venues.length > 0 && (
            <section aria-labelledby="where" className="min-w-0">
              <h2 id="where" className="display text-2xl">Where we went</h2>
              <ul className="mt-4 space-y-2">
                {venues.map((v, i) => (
                  <li key={i} className="flex min-h-11 items-center justify-between gap-3 rounded border border-line bg-night-2 px-3">
                    <Link href={`/places#${placeAnchor(v.place_key)}`} className="truncate font-bold hover:text-maize">{v.name}</Link>
                    <span className="flex shrink-0 items-center gap-3">
                      <span className={`mono ${v.kind === "eat" ? "text-pink" : "text-maize"}`}>{v.kind === "eat" ? "Eat" : "Party"}</span>
                      {v.url && (
                        <a href={v.url} target="_blank" rel="noopener noreferrer nofollow" className="mono tap -mr-2 text-dim hover:text-ink" aria-label={`${v.name} website`}>
                          Site
                        </a>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {songs.length > 0 && (
            <section aria-labelledby="songs" className="min-w-0">
              <h2 id="songs" className="display text-2xl">Songs of the night</h2>
              <ol className="mt-4 space-y-2">
                {songs.map((t, i) => {
                  const href = t.url ?? (t.source === "upload" ? "#media" : spotifySearch(t));
                  const external = !href.startsWith("#");
                  return (
                    <li key={i}>
                      <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})} className="flex min-h-11 items-center justify-between gap-3 rounded border border-line bg-night-2 px-3 hover:border-maize">
                        <span className="min-w-0 truncate"><strong>{t.title}</strong>{t.artist ? <span className="text-dim"> · {t.artist}</span> : null}</span>
                        <span className="mono shrink-0 text-maize">{t.url ? "Play" : t.source === "upload" ? "Listen" : "Find it"}</span>
                      </a>
                    </li>
                  );
                })}
              </ol>
              {/* Private posts aren't on the playlists page, so don't link to a spot that isn't there. */}
              <Link href={post.private ? "/playlists" : `/playlists#${post.slug}`} className="mono tap mt-2 -ml-2 text-dim hover:text-maize">All playlists</Link>
            </section>
          )}
        </div>
      )}

      {gallery.length > 0 && (
        <section id="media" aria-label="Photos, videos and music" className="mt-12 grid max-w-4xl grid-cols-2 gap-x-2 gap-y-4 sm:mt-16 sm:gap-x-4 sm:gap-y-6">
          {gallery.map((m) => (
            <MediaBlock key={m.id} item={m} base={env.MEDIA_PUBLIC_URL} canEdit={canEdit} wide={m.id === loneLeadPhoto} />
          ))}
        </section>
      )}

      {album && album.items.length > 0 && (
        <section id="album" aria-labelledby="album-h" className="mt-14 max-w-4xl scroll-mt-4 sm:mt-16">
          <h2 id="album-h" className="display text-3xl">The album</h2>
          <p className="mt-2 text-dim">
            Every photo and video from the night. Only people who were there see this, not people you share the post with.
          </p>
          <ul className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
            {album.items.map((m) => {
              const src = `/api/posts/${post.slug}/album/${m.r2_key}`;
              return (
                <li key={m.r2_key} className="min-w-0 overflow-hidden rounded bg-night-2">
                  {m.kind === "video" ? (
                    <video src={src} controls playsInline preload="none" className="aspect-square w-full bg-black object-cover" />
                  ) : m.kind === "photo" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={src} alt={m.caption ?? (m.nickname ? `From ${m.nickname}` : "From the night")} loading="lazy" className="aspect-square w-full object-cover" />
                  ) : (
                    <div className="grid aspect-square place-items-center p-3"><audio src={src} controls preload="none" className="w-full" /></div>
                  )}
                  <div className="flex items-center justify-between gap-1 pl-2 text-sm">
                    <span className="min-w-0 truncate text-dim">{m.caption ?? m.nickname ?? ""}</span>
                    <span className="flex shrink-0 items-center">
                      <Link href={`/takedown?post=${post.slug}&pick=${encodeURIComponent(`u:${m.r2_key}`)}`} className="mono inline-flex min-h-11 items-center px-2 text-dim hover:text-pink" aria-label="Ask for this to come down">
                        Report
                      </Link>
                      <SaveToPhotos src={src} kind={m.kind} label={`Save ${m.kind}${m.nickname ? ` from ${m.nickname}` : ""}`} />
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <HostCallout className="mt-14 max-w-4xl sm:mt-16" />

      <p className="mt-12 border-t border-line pt-4 text-sm text-dim sm:mt-16 sm:pt-6">
        In something you want gone?{" "}
        <Link href={`/takedown?post=${post.slug}`} className="relative underline underline-offset-4 after:absolute after:-inset-x-1 after:-inset-y-3 hover:text-pink">
          Ask for a takedown
        </Link>
        . No questions asked.
      </p>

      {member && (member.role === "admin" || member.email === post.author_email) && (
        <form action={deletePost} className="mt-4">
          <input type="hidden" name="id" value={post.id} />
          <ConfirmSubmit message="Delete this post and its uploads for good? It can't be undone." className="min-h-11 text-sm text-dim underline underline-offset-4 hover:text-pink">
            Delete this post and its uploads
          </ConfirmSubmit>
        </form>
      )}
    </article>
  );
}
