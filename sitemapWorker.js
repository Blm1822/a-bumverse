// Builds the sitemap URL list on its own thread, with its own database
// connection, so the big catalog queries (every artist, album and song) can
// never freeze the site. server.js sends { base } and gets { list } back.
import { parentPort } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Its own READ-ONLY connection. It must not import db.js: that module runs the
// start-up migrations and cleanups (writes), which would lock the database
// against the website's own writes while they run.
const dir = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const db = new DatabaseSync(path.join(dir, 'imudb.sqlite'), { readOnly: true });
db.exec('PRAGMA busy_timeout = 5000;');
const all = (sql, ...args) => db.prepare(sql).all(...args);
const decadeCounts = () => all(`SELECT CAST(substr(release_date, 1, 3) || '0' AS INTEGER) as decade, COUNT(*) as n
  FROM albums WHERE release_date IS NOT NULL AND length(release_date) >= 4 GROUP BY decade ORDER BY decade ASC`);
const genreCounts = (limit) => all('SELECT genre, COUNT(DISTINCT album_mbid) as n FROM album_genres GROUP BY genre ORDER BY n DESC, genre ASC LIMIT ?', limit);
// People worth a search result: on 3+ albums (as the artist or credited on a
// track), or with a bio. The rest are thin pages: they stay on the site but out
// of the sitemap, and their pages say noindex (server.js thinPerson).
const MIN_PERSON_ALBUMS = 3;
export const sitemapArtistsSql = `WITH ap AS (
    SELECT artist_mbid AS m, album_mbid AS al FROM album_artists
    UNION
    SELECT c.artist_mbid, t.album_mbid FROM track_credits c JOIN tracks t ON t.id = c.track_id WHERE c.artist_mbid IS NOT NULL
  ), k AS (SELECT m, COUNT(*) AS n FROM ap GROUP BY m)
  SELECT a.mbid AS id, substr(a.credits_fetched_at, 1, 10) AS lastmod
  FROM artists a LEFT JOIN k ON k.m = a.mbid
  WHERE COALESCE(k.n, 0) >= ? OR (a.bio IS NOT NULL AND a.bio != '')`;
const sitemapArtists = () => all(sitemapArtistsSql, MIN_PERSON_ALBUMS);
const sitemapAlbums = () => all('SELECT mbid as id, substr(added_at, 1, 10) as lastmod FROM albums');
const sitemapSongs = () => all(`SELECT t.album_mbid as albumId, t.position as pos
  FROM tracks t JOIN track_credits c ON c.track_id = t.id
  WHERE t.position IS NOT NULL
    AND (c.artist_mbid IS NULL OR EXISTS (SELECT 1 FROM artists a WHERE a.mbid = c.artist_mbid))
  GROUP BY t.id HAVING COUNT(DISTINCT lower(COALESCE(c.artist_mbid, c.name))) >= 2`);

const STATIC_PAGES = ['/', '/people', '/people?role=producer', '/people?role=songwriter', '/people?role=performer', '/people?role=engineering',
  '/trending', '/top-rated', '/on-this-day', '/in-memoriam', '/artists', '/recent'];

export function buildSitemapEntries(base) {
  // Every browse/category page plus every artist and album. Category pages catch timely
  // searches (In Memoriam right after a death) and evergreen decade/genre queries.
  const out = STATIC_PAGES.map((p) => ({ loc: `${base}${p}` }));
  for (const { decade } of decadeCounts()) out.push({ loc: `${base}/decade/${decade}` });
  for (const { genre } of genreCounts(100)) out.push({ loc: `${base}/genre?name=${encodeURIComponent(genre)}` });
  // people whose full career was just filled in carry a lastmod, so Google re-reads them
  for (const a of sitemapArtists()) out.push({ loc: `${base}/artist/${a.id}`, lastmod: a.lastmod || null });
  for (const al of sitemapAlbums()) out.push({ loc: `${base}/album/${al.id}`, lastmod: al.lastmod || null });
  // Song pages stay on the site but out of the sitemap (Dec 29 2026): Google was
  // spending its visits on them instead of albums and people.
  if (process.env.SITEMAP_SONGS === 'on') for (const s of sitemapSongs()) out.push({ loc: `${base}/album/${s.albumId}/track/${encodeURIComponent(s.pos)}` });
  return out;
}

if (parentPort) {
  parentPort.on('message', ({ base }) => {
    const t0 = Date.now();
    try {
      const list = buildSitemapEntries(base);
      parentPort.postMessage({ base, list, ms: Date.now() - t0 });
    } catch (err) {
      parentPort.postMessage({ base, error: err.message, ms: Date.now() - t0 });
    }
  });
}
