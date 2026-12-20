import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'av-sp-'));
const dbm = await import('./db.js');
const db = dbm.default;

const today = new Date().toISOString().slice(5, 10);
const add = (mbid, title, artist, year) => db.prepare(
  'INSERT INTO albums (mbid, title, type, release_date, artist_credit, cover_art_url) VALUES (?,?,?,?,?,?)'
).run(mbid, title, 'Album', `${year}-${today}`, artist, 'https://x/c.jpg');

test('On This Day for Shorts/Bluesky skips classical (untagged) and live tapes', () => {
  add('a1', 'Die Kunst der Fuge', 'Johann Sebastian Bach, Bengt Tribukait', 1990);
  add('a2', 'Brandenburgische Konzerte Nr. 1-4', 'I Barocchisti, Diego Fasolis', 2008);
  add('a3', 'Definitely Maybe Tour - 1994-12-18 - Manchester Academy', 'Oasis', 1994);
  add('a4', 'Kind of Blue', 'Miles Davis', 1959);
  add('a5', 'A Night at the Opera', 'Queen', 1975);
  add('a6', '10 CDs', 'Jascha Heifetz', 2010);
  const picks = dbm.onThisDayAlbumsForSocial(60).map((a) => a.id).sort();
  assert.deepEqual(picks, ['a4', 'a5']);
});

test('"Who played on" picks query still runs with the classical filter', () => {
  assert.ok(Array.isArray(dbm.albumsForCreditsShort(10)));
  assert.ok(Array.isArray(dbm.trendingAlbumsForSocial(5)));
});
