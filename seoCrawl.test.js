import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isSearchEngine, isBotRequest } from './botRules.js';

test('search engines are recognised (and are still bots for analytics)', () => {
  const g = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
  assert.equal(isSearchEngine(g), true);
  assert.equal(isSearchEngine('Mozilla/5.0 (compatible; bingbot/2.0)'), true);
  assert.equal(isSearchEngine('Mozilla/5.0 (compatible; GPTBot/1.0)'), false);
  assert.equal(isSearchEngine('Mozilla/5.0 (Macintosh) Chrome/150.0'), false);
  assert.equal(isBotRequest(g, null), true);
});

test('sitemap lists people on 3+ albums or with a bio, not one-credit people', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-'));
  const db = new DatabaseSync(path.join(dir, 'imudb.sqlite'));
  db.exec(`CREATE TABLE artists (mbid TEXT PRIMARY KEY, name TEXT, bio TEXT, credits_fetched_at TEXT);
    CREATE TABLE album_artists (album_mbid TEXT, artist_mbid TEXT);
    CREATE TABLE tracks (id INTEGER PRIMARY KEY, album_mbid TEXT, position TEXT);
    CREATE TABLE track_credits (id INTEGER PRIMARY KEY, track_id INTEGER, kind TEXT, name TEXT, artist_mbid TEXT, role TEXT);
    INSERT INTO artists VALUES ('big', 'Big Act', NULL, NULL), ('session', 'Session Player', NULL, NULL), ('one', 'One Credit', NULL, NULL), ('bio', 'Has Bio', 'A bio.', NULL);
    INSERT INTO album_artists VALUES ('a1','big'),('a2','big'),('a3','big');
    INSERT INTO tracks VALUES (1,'a1','1'),(2,'a2','1'),(3,'a3','1'),(4,'a3','2');
    INSERT INTO track_credits VALUES (1,1,'performer','Session Player','session','bass'),(2,2,'performer','Session Player','session','bass'),
      (3,3,'performer','Session Player','session','bass'),(4,4,'performer','Session Player','session','bass'),(5,1,'writer','One Credit','one',NULL);`);
  db.close();
  process.env.DATA_DIR = dir;
  const { sitemapArtistsSql } = await import('./sitemapWorker.js');
  const ro = new DatabaseSync(path.join(dir, 'imudb.sqlite'), { readOnly: true });
  const ids = ro.prepare(sitemapArtistsSql).all(3).map((r) => r.id).sort();
  assert.deepEqual(ids, ['big', 'bio', 'session']);
});
