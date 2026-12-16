// Lightweight Wikipedia lookup for artist bios + photos. MusicBrainz has no
// biography text, so this fills that gap. No rate limit like MusicBrainz, but
// still identify ourselves and cache results (in the artists table) so we
// only ever hit this once per artist.

const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const WIKI_SUMMARY = 'https://en.wikipedia.org/api/rest_v1/page/summary';
const USER_AGENT = 'Albumverse/0.3.0 (music database project; contact: none)';

// Common-word artist names (Heart, Kiss, Yes, Cream, Rush...) collide with
// unrelated Wikipedia articles. A direct title match isn't trustworthy on its
// own - the extract has to actually read like a musician/band bio.
const MUSIC_KEYWORDS =
  /\bband\b|musician|singer|composer|rapper|songwriter|orchestra|rock group|\bgroup\b|\bduo\b|\btrio\b|vocalist|guitarist|drummer|record label|discography|grammy|debut album|formed in|\brock\b|\bpop\b|\bmetal\b|hip hop|\bjazz\b/i;

export function looksMusical(text) {
  return !!text && MUSIC_KEYWORDS.test(text);
}

async function fetchSummary(title) {
  const url = `${WIKI_SUMMARY}/${encodeURIComponent(title.replace(/ /g, '_'))}`;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  if (!res.ok) return null;
  const data = await res.json();
  if (data.type === 'disambiguation') return null;
  return data;
}

async function searchBestTitle(query) {
  const url = `${WIKI_API}?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=5`;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  if (!res.ok) return null;
  const data = await res.json();
  const results = (data.query && data.query.search) || [];
  const best = results.find((r) => looksMusical(r.snippet));
  return best ? best.title : null;
}

// `hint` is MusicBrainz's disambiguation string for this artist (e.g. "rock
// band, Ann and Nancy Wilson" for Heart) - folded into the search query when
// the direct title lookup doesn't clearly land on a music-related page.
export async function getArtistBio(name, hint) {
  let summary = await fetchSummary(name);
  if (summary && !looksMusical(summary.extract)) summary = null;

  // Wikipedia's own disambiguation convention for common-word band names
  // (Heart (band), Yes (band), Kiss (band)...) - worth trying directly
  // before falling back to a general search.
  if (!summary) {
    summary = await fetchSummary(`${name} (band)`);
    if (summary && !looksMusical(summary.extract)) summary = null;
  }

  if (!summary) {
    const query = hint ? `${name} ${hint}` : name;
    const title = await searchBestTitle(query);
    if (title) summary = await fetchSummary(title);
    if (summary && !looksMusical(summary.extract)) summary = null;
  }

  if (!summary || !summary.extract) return null;
  return {
    bio: summary.extract,
    imageUrl: summary.thumbnail ? summary.thumbnail.source : null,
    wikiUrl: (summary.content_urls && summary.content_urls.desktop && summary.content_urls.desktop.page) || null,
  };
}

// A short Wikipedia summary of an album, if there's a page for it.
export async function getAlbumBlurb(title, artist) {
  for (const t of [`${title} (${artist} album)`, `${title} (album)`, title]) {
    try {
      const s = await fetchSummary(t);
      if (s?.extract && looksMusical(s.extract) && s.extract.toLowerCase().includes(String(artist).toLowerCase().split(' ')[0])) return s.extract;
    } catch {}
  }
  return null;
}

// Before any tribute goes out (YouTube Short, Bluesky post, weekly episode):
// a musician's own Wikipedia summary must already report the death. Death
// dates come from Wikidata and MusicBrainz, which anyone can edit, and a
// wrong one (a living singer, or an actor with a spoken-word credit) would
// mean a public tribute to someone alive or not a musician. Wikipedia's
// article is the check: it has to read as a musician (looksMusical) and
// state the death year ("died", "(1941 – 2026)", "was an ...").
// Cached for an hour so the posters don't refetch every check.
const deathChecks = new Map();
export function deathConfirmedBy(extract, diedDate) {
  const year = String(diedDate || '').slice(0, 4);
  if (!extract || !/^\d{4}$/.test(year) || !extract.includes(year)) return false;
  return /\bdied\b|\bwas an?\b|\d{4}\s*[–—-]\s*[^)]*\b\d{4}\b/.test(extract) && !/\b(is|are) an?\b[^.]*\b(singer|musician|rapper|songwriter|band|guitarist|drummer|composer|producer)/i.test(extract.split('. ')[0]);
}
// The page summary API (used for bios) drops the parentheses from the first
// sentence, so "Kevin Godley (7 October 1945 – 6 December 2026) was an
// English musician" comes back as "Kevin Godley was an English musician": no
// year, and every tribute whose article didn't also say "died" was held
// (Dec 2026: Godley, La Monte Young, Ralph Siegel...). The article's intro
// from the regular API keeps them.
export async function fetchIntro(title) {
  const url = `${WIKI_API}?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(title)}`;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  if (!res.ok) return null;
  const pages = (await res.json())?.query?.pages || {};
  const page = Object.values(pages)[0];
  return page?.extract || null;
}
export const titleFromWikiUrl = (u) => {
  const m = /\/wiki\/([^?#]+)/.exec(String(u || ''));
  return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : null;
};

export async function verifiedDeath(person, deps = {}) {
  const lookupBio = deps.getArtistBio || getArtistBio;
  const lookupIntro = deps.fetchIntro || fetchIntro;
  const key = `${person.id || person.name}|${person.diedDate}`;
  const hit = deathChecks.get(key);
  if (hit && Date.now() - hit.at < 60 * 60 * 1000) return hit.value;
  let value = { ok: false, reason: 'no music Wikipedia article' };
  try {
    const bio = await lookupBio(person.name, person.disambiguation);
    if (bio?.bio) {
      let confirmed = deathConfirmedBy(bio.bio, person.diedDate);
      if (!confirmed) {
        const title = titleFromWikiUrl(bio.wikiUrl) || person.name;
        const intro = await lookupIntro(title).catch(() => null);
        confirmed = !!intro && deathConfirmedBy(intro, person.diedDate);
      }
      value = confirmed
        ? { ok: true, bio: bio.bio, imageUrl: bio.imageUrl || null }
        : { ok: false, reason: 'Wikipedia doesn’t report the death yet' };
    }
  } catch (err) { value = { ok: false, reason: err.message }; }
  if (!deps.getArtistBio) deathChecks.set(key, { at: Date.now(), value });
  if (!value.ok) console.log(`Tribute held for ${person.name}: ${value.reason}`);
  return value;
}
