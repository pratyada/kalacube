import type { MetadataRoute } from 'next';
import { API_BASE, SITE } from '@/lib/seo';

// Regenerate the sitemap at most hourly so new artists/artworks surface without
// rebuilding, while still being cached between requests. The fetches below must
// be cacheable too: a `cache: 'no-store'` fetch makes the whole route dynamic,
// which is why this file used to be rebuilt on every request with "now" as the
// lastmod of every static page.
export const revalidate = 3600;

// One request per list, sized above the catalogue (583 artists / 2,319
// artworks on 23 Dec 2026). Do NOT page through the artworks list: it sorts on
// createdAt alone and ~1,100 old artworks have none, so skip/limit pages
// overlap (a page-1..3 walk returned 280 duplicates and missed 280 artworks).
const MAX_ITEMS = 20000;

type Artist = { username?: string; artworkCount?: number };
type Artwork = {
  _id?: string;
  createdAt?: string;
  images?: string[];
  artist?: { username?: string };
};
type Post = { slug?: string; publishedAt?: string };

/** Every item of an /api/explore list, in one request. */
async function fetchAll<T>(path: string): Promise<T[]> {
  const res = await fetch(`${API_BASE}${path}?limit=${MAX_ITEMS}`, {
    next: { revalidate },
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const json = await res.json();
  const items: T[] = json.data?.items || [];
  const total = Number(json.data?.total ?? items.length);
  if (items.length < total) {
    console.warn(`sitemap: ${path} returned ${items.length} of ${total} items; raise MAX_ITEMS`);
  }
  return items;
}

async function fetchPostsCached(): Promise<Post[]> {
  const res = await fetch(`${API_BASE}/api/explore/posts`, { next: { revalidate } });
  if (!res.ok) throw new Error(`/api/explore/posts: HTTP ${res.status}`);
  const json = await res.json();
  return json.data?.items || [];
}

/** YYYY-MM-DD, or undefined for a missing/invalid date. */
function day(d?: string | Date): string | undefined {
  if (!d) return undefined;
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? undefined : t.toISOString().slice(0, 10);
}

/**
 * When an artwork was added. Older records have no createdAt, but a MongoDB
 * ObjectId starts with its creation time (seconds since 1970, 8 hex digits).
 */
function artworkDay(w: Artwork): string | undefined {
  const created = day(w.createdAt);
  if (created) return created;
  if (w._id && /^[0-9a-f]{24}$/i.test(w._id)) {
    return day(new Date(parseInt(w._id.slice(0, 8), 16) * 1000));
  }
  return undefined;
}

const newest = (dates: (string | undefined)[]) =>
  dates.filter(Boolean).sort().pop() as string | undefined;

// Next.js writes <loc>/<image:loc> without XML-escaping, so keep characters
// that would break the XML out of image URLs (S3 object paths, no query).
const xmlSafeUrl = (u: string) =>
  u.replace(/[&<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// Last real content change of each static page (from git history of the page
// file). Bump the date when you change what a page says.
const STATIC_PAGES: Array<[string, string, MetadataRoute.Sitemap[number]['changeFrequency'], number]> = [
  ['/all-categories', '2026-09-16', 'weekly', 0.7],
  ['/pricing', '2026-09-20', 'monthly', 0.8],
  ['/roadmap', '2026-09-16', 'monthly', 0.6],
  ['/blog/ai-and-the-future-of-human-art', '2026-09-14', 'monthly', 0.7],
  ['/faqs', '2026-09-12', 'monthly', 0.5],
  ['/contact', '2026-09-16', 'yearly', 0.4],
  ['/privacy', '2026-09-16', 'yearly', 0.3],
  ['/terms', '2026-09-16', 'yearly', 0.3],
  ['/refund-policy', '2026-09-16', 'yearly', 0.3],
  ['/shipping-policy', '2026-09-16', 'yearly', 0.3],
  ['/pricing-policy', '2026-09-17', 'yearly', 0.3],
  // /events is left out while it is a "coming soon" placeholder: add it back
  // (with its date) when it lists real events.
];
const HOME_PAGE_DATE = '2026-11-13';
const BLOG_INDEX_DATE = '2026-09-20';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Artists and artworks are 98% of the sitemap: if either list fails, throw.
  // During an hourly revalidation Next then keeps serving the last good sitemap
  // (and a build fails loudly) instead of caching a 19-URL sitemap for an hour.
  // Only the 15 guides may drop out on their own.
  const [artists, artworks, posts] = await Promise.all([
    fetchAll<Artist>('/api/explore/artists'),
    fetchAll<Artwork>('/api/explore/artworks'),
    fetchPostsCached().catch(() => [] as Post[]),
  ]);

  // Percent-encode dynamic path segments so special characters (e.g. a username
  // like "ruffle&clay") produce valid URLs and don't break the sitemap XML.
  const enc = (s: string) => encodeURIComponent(String(s));

  // Newest artwork overall (home, gallery and artist list show artworks) and
  // per artist (an artist page changes when a work is added).
  const newestArtwork = newest(artworks.map(artworkDay));
  const newestByArtist = new Map<string, string>();
  for (const w of artworks) {
    const u = w.artist?.username;
    const d = artworkDay(w);
    if (u && d && d > (newestByArtist.get(u) || '')) newestByArtist.set(u, d);
  }

  // Pages worth listing. An artwork page needs its picture: 21 artworks have no
  // image (3 of them are "Test" listings). It also needs a public artist: the
  // artist list leaves out internal accounts ("devteam" holds two logo uploads,
  // medium "TESY"). An artist page needs at least one work with a picture.
  const listedArtists = new Set(
    artists.filter((a) => a?.username && (a.artworkCount ?? 0) > 0).map((a) => a.username as string),
  );
  const shownArtworks = artworks.filter(
    (w) => w?._id && w.images?.[0] && listedArtists.has(w.artist?.username || ''),
  );
  const artistsWithPictures = new Set(shownArtworks.map((w) => w.artist?.username as string));

  const hubRoutes: MetadataRoute.Sitemap = [
    { url: SITE, lastModified: newest([HOME_PAGE_DATE, newestArtwork]), changeFrequency: 'daily', priority: 1 },
    { url: `${SITE}/explore`, lastModified: newestArtwork, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE}/all-artist`, lastModified: newestArtwork, changeFrequency: 'daily', priority: 0.9 },
    {
      url: `${SITE}/blog`,
      lastModified: newest([BLOG_INDEX_DATE, ...posts.map((p) => day(p.publishedAt))]),
      changeFrequency: 'weekly',
      priority: 0.7,
    },
  ];

  const staticRoutes: MetadataRoute.Sitemap = STATIC_PAGES.map(([path, date, changeFrequency, priority]) => ({
    url: `${SITE}${path}`,
    lastModified: date,
    changeFrequency,
    priority,
  }));

  // Topical art-style / category guides (/blog/{slug}).
  const guideRoutes: MetadataRoute.Sitemap = posts
    .filter((p) => p?.slug)
    .map((p) => ({
      url: `${SITE}/blog/${enc(p.slug as string)}`,
      lastModified: day(p.publishedAt),
      changeFrequency: 'monthly' as const,
      priority: 0.7,
    }));

  // Artist pages. Only artists with at least one work that has a picture: an
  // empty portfolio ("Artist Portfolio (0 works)") is a thin page Google will
  // not index. /blog/{username} is NOT listed: that page's canonical is
  // /artist/{username}, and a sitemap must only list canonical URLs.
  const artistRoutes: MetadataRoute.Sitemap = artists
    .filter((a) => a?.username && artistsWithPictures.has(a.username))
    .map((a) => ({
      url: `${SITE}/artist/${enc(a.username as string)}`,
      lastModified: newestByArtist.get(a.username as string),
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    }));

  const artworkRoutes: MetadataRoute.Sitemap = shownArtworks
    .map((w) => ({
      url: `${SITE}/art-work/${enc(w._id as string)}`,
      // Real per-artwork date so the sitemap signal is honest (never "now").
      lastModified: artworkDay(w),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
      images: [xmlSafeUrl(w.images![0])],
    }));

  // List each URL once (keep the first) even if the API repeats an item.
  const seen = new Set<string>();
  return [...hubRoutes, ...staticRoutes, ...guideRoutes, ...artistRoutes, ...artworkRoutes].filter(
    (e) => !seen.has(e.url) && Boolean(seen.add(e.url)),
  );
}
