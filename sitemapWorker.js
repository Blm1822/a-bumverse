// Builds the sitemap URL list on its own thread, with its own database
// connection, so the big catalog queries (every artist, album and song) can
// never freeze the site. server.js sends { base } and gets { list } back.
import { parentPort } from 'node:worker_threads';
import { decadeCounts, genreCounts, sitemapArtists, sitemapAlbums, sitemapSongs } from './db.js';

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
