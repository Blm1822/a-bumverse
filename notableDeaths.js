// Tributes for well-known musicians who aren't on Albumverse yet.
//
// The Wikidata death check (wikidataDeaths.js) only ever matched artists
// already in this database, so when a famous musician who wasn't here died,
// the site and the YouTube channel missed it entirely - and "Remembering ..."
// Shorts are the channel's best format by far. This adds them first: the
// artist, their life span, and a handful of studio albums (so the page and
// the Short have cover art), then the normal death check marks them and the
// posters do the rest.
//
// "Well known" = a Wikipedia article in at least MIN_WIKI_LANGUAGES languages
// (Wikidata sitelinks), which keeps this to people with a real audience.
// Only recent deaths (MAX_AGE_DAYS) - a tribute weeks later isn't timely.
import { getArtistLocal, upsertArtist, setArtistLifespan, upsertAlbum, setAlbumCredits, markSongCredits, markEnriched, albumExists, getAppState, setAppState } from './db.js';
import { getArtistDetail, getArtistReleaseGroups, getAlbumDetail } from './mb.js';
import { addDiscogsCredits } from './trackCredits.js';

export const MIN_WIKI_LANGUAGES = 15;
export const MAX_AGE_DAYS = 14;
const MAX_IMPORTS_PER_CHECK = 3;
const ALBUMS_PER_ARTIST = 10;
const EXCLUDED = new Set(['Compilation', 'Live', 'Remix', 'DJ-mix', 'Mixtape/Street', 'Demo', 'Interview', 'Audiobook', 'Spokenword']);
const triedKey = (mbid) => `notable_death_import:${mbid}`;
// A failed import is tried again (Dec 2026: deaths during the site's outage
// were "tried" once, failed, and never retried): up to MAX_TRIES, at least
// RETRY_AFTER_MS apart. Stored value: "done:<iso>", "skip:<why>:<iso>", or
// "fail:<n>:<iso>". A bare ISO date is the old marker, written *before* each
// attempt, so it doesn't say whether the import worked: treat it as one failure.
export const MAX_TRIES = 4;
export const RETRY_AFTER_MS = 3 * 60 * 60 * 1000;
export function shouldSkip(stored, now = Date.now()) {
  if (!stored) return false;
  const m = /^fail:(\d+):(.+)$/.exec(stored);
  if (/^(done|skip):/.test(stored)) return true;
  if (!m) return now - Date.parse(stored) < RETRY_AFTER_MS; // old marker
  return Number(m[1]) >= MAX_TRIES || now - Date.parse(m[2]) < RETRY_AFTER_MS;
}
const failCount = (stored) => (/^\d{4}-/.test(stored || '') ? 1 : Number(/^fail:(\d+):/.exec(stored || '')?.[1] || 0));

// Which reported deaths to add: notable, recent, not already here, not tried before.
export function pickNotableMissing(deaths, { exists, tried, now = Date.now() }) {
  const cutoff = new Date(now - MAX_AGE_DAYS * 86400000).toISOString().slice(0, 10);
  const seen = new Set();
  return deaths
    .filter((d) => d.links >= MIN_WIKI_LANGUAGES && d.diedDate >= cutoff && !exists(d.mbid) && !tried(d.mbid))
    .filter((d) => !seen.has(d.mbid) && seen.add(d.mbid))
    .sort((a, b) => b.links - a.links)
    .slice(0, MAX_IMPORTS_PER_CHECK);
}

// Most recent studio albums/EPs first is wrong for a tribute - the classics
// are what people look for - so take them in release order.
export function pickAlbums(releaseGroups) {
  return releaseGroups
    .filter((rg) => ['Album', 'EP'].includes(rg.primaryType) && !rg.secondaryTypes.some((t) => EXCLUDED.has(t)))
    .sort((a, b) => String(a.date || '9999').localeCompare(String(b.date || '9999')))
    .slice(0, ALBUMS_PER_ARTIST);
}

export async function importNotableDeaths(deaths, deps = {}) {
  const exists = deps.exists || ((mbid) => !!getArtistLocal(mbid));
  const tried = deps.tried || ((mbid) => shouldSkip(getAppState(triedKey(mbid))));
  const markTried = deps.markTried || ((mbid, why = 'done') => setAppState(triedKey(mbid), `${why}:${new Date().toISOString()}`));
  const markFailed = deps.markFailed || ((mbid) => setAppState(triedKey(mbid), `fail:${failCount(getAppState(triedKey(mbid))) + 1}:${new Date().toISOString()}`));
  const mb = deps.mb || { getArtistDetail, getArtistReleaseGroups, getAlbumDetail };
  const out = [];
  for (const d of pickNotableMissing(deaths, { exists, tried })) {
    try {
      const detail = await mb.getArtistDetail(d.mbid);
      if (!detail?.name || detail.type === 'Group') { markTried(d.mbid, 'skip:not a person'); continue; }
      (deps.upsertArtist || upsertArtist)({ mbid: d.mbid, name: detail.name, disambiguation: detail.disambiguation });
      (deps.setArtistLifespan || setArtistLifespan)(d.mbid, { type: detail.type, bornDate: detail.bornDate, diedDate: detail.endDate || d.diedDate });
      let added = 0;
      for (const rg of pickAlbums(await mb.getArtistReleaseGroups(d.mbid))) {
        if ((deps.albumExists || albumExists)(rg.id)) continue;
        try {
          const album = await mb.getAlbumDetail(rg.id);
          if (deps.saveAlbum) deps.saveAlbum(album, d.mbid);
          else {
            const { albumCredits } = await addDiscogsCredits(album);
            upsertAlbum(album, [d.mbid]);
            if (albumCredits.length) setAlbumCredits(album.id, albumCredits);
            markSongCredits(album.id);
            markEnriched(album.id);
          }
          added++;
        } catch (err) {
          console.error(`notable-death import: album ${rg.title} failed:`, err.message);
        }
      }
      markTried(d.mbid);
      console.log(`Notable death: added ${detail.name} (${d.links} Wikipedia languages, died ${d.diedDate}) with ${added} albums`);
      out.push({ mbid: d.mbid, name: detail.name, albums: added });
    } catch (err) {
      markFailed(d.mbid);
      console.error(`notable-death import failed for ${d.mbid} (will retry):`, err.message);
    }
  }
  return out;
}
