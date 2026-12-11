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
const sitemapArtists = () => all('SELECT mbid as id, substr(credits_fetched_at, 1, 10) as lastmod FROM artists');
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
  for (const s of sitemapSongs()) out.push({ loc: `${base}/album/${s.albumId}/track/${encodeURIComponent(s.pos)}` });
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
