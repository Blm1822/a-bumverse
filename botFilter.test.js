import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { findBotRowIds } from './botRules.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'av-bots-'));
const db = await import('./db.js');

const OLD_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0';
const OLD_FF = 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0';
// "Current" Chrome moves with the calendar, like the cutoff does.
const NEW_CHROME = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${db.oldBrowserCutoffs().Chrome + 10}.0.0.0 Safari/537.36`;
const OLD_ANDROID = 'Mozilla/5.0 (Linux; Android 7.0; SM-G930V) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

const human = () => db.analyticsSummary().today;

test('old desktop browser IDs are bots; current ones and old phones are not', () => {
  assert.equal(db.isOldDesktopBrowser(OLD_EDGE), true);
  assert.equal(db.isOldDesktopBrowser(OLD_FF), true);
  assert.equal(db.isOldDesktopBrowser(NEW_CHROME), false);
  assert.equal(db.isOldDesktopBrowser(OLD_ANDROID), false);
  assert.equal(db.isOldDesktopBrowser(IPHONE), false);
  assert.equal(db.isBotTraffic(OLD_EDGE), true);
  assert.equal(db.isBotTraffic(NEW_CHROME, null, '{search_term_string}'), true);
  assert.equal(db.isBotTraffic(NEW_CHROME), false);
});

test('one visitor opening 100+ different pages becomes a bot; many people sharing a browser ID do not', () => {
  const before = human();
  // 30 real people on the same iPhone + Safari, 5 pages each = 150 distinct pages for that browser ID.
  for (let u = 0; u < 30; u++) for (let i = 0; i < 5; i++) db.logPageView({ path: `/album/p${u}-${i}`, referrer: i ? 'https://albumverse.com/' : 'https://www.google.com/', userAgent: IPHONE, ip: `10.0.0.${u}` }); // each visit lands first, then clicks around
  assert.equal(human() - before, 150);
  // One scraper with the same ID from one address.
  for (let i = 0; i < 130; i++) db.logPageView({ path: `/artist/s${i}`, userAgent: IPHONE, ip: '203.0.113.9' });
  assert.equal(human() - before, 150, 'scraper pages, including its first 100, stop counting');
  assert.equal(db.isBotTraffic(IPHONE, null, null, '203.0.113.9'), true);
  assert.equal(db.isBotTraffic(IPHONE, null, null, '10.0.0.1'), false);
});

test('reclassify catches stored rows from before the new rules', () => {
  const before = human();
  db.logPageView({ path: '/search', query: '{"q":"x"}', userAgent: NEW_CHROME, ip: '10.1.1.1' });
  assert.equal(human() - before, 1);
  assert.ok(db.reclassifyBotTraffic() >= 0);
  assert.equal(human() - before, 1, 'real visit kept');
});

test('Nov 2026 scrapers: rolling version cutoffs, old desktop Safari, forged self-referrers', () => {
  const nov = Date.parse('2026-11-20T12:00:00Z');
  const c = db.oldBrowserCutoffs(nov);
  assert.ok(c.Chrome >= 140 && c.Chrome <= 146, `chrome cutoff ${c.Chrome}`);
  const mac = (v) => `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Safari/605.1.15`;
  const win = (v) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v}.0.0.0 Safari/537.36`;
  const ff = (v) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`;
  // Seen in the analytics: all bots now.
  for (const ua of [mac('17.0'), mac('17.2'), win(125), win(130), win(135), ff(128),
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.6613.85 Safari/537.36']) {
    assert.equal(db.isOldDesktopBrowser(ua, nov), true, ua);
  }
  // Current browsers, Safari on an older Mac stuck at 17.6, Firefox ESR, and phones: people.
  for (const ua of [mac('17.6'), mac('26.1'), win(154), ff(140), ff(150),
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.7 Mobile/15E148 Safari/604.1']) {
    assert.equal(db.isOldDesktopBrowser(ua, nov), false, ua);
  }
  // A year later the same Chrome 154 counts as old, with no code change.
  assert.equal(db.isOldDesktopBrowser(win(154), Date.parse('2027-12-01T00:00:00Z')), true);
  // Forged referrers.
  const now = mac('26.1');
  assert.equal(db.isBotTraffic(now, 'http://albumverse.com'), true);
  assert.equal(db.isBotTraffic(now, 'http://albumverse.com/'), true);
  assert.equal(db.isBotTraffic(now, 'https://albumverse.com'), true);
  assert.equal(db.isBotTraffic(now, 'https://albumverse.com/'), false);
  assert.equal(db.isBotTraffic(now, 'https://albumverse.com/album/x'), false);
  assert.equal(db.isBotTraffic(now, 'https://www.google.com/'), false);
  assert.equal(db.isBotTraffic(now, 'https://www.google.com'), true, 'Google always sends the slash');
  assert.equal(db.isBotTraffic(now, 'https://duckduckgo.com'), true);
});

test('one visitor opening 40+ different pages in a day is a bot', () => {
  const before = human();
  const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';
  for (let i = 0; i < 35; i++) db.logPageView({ path: `/album/fan${i}`, referrer: 'https://albumverse.com/album/x', userAgent: ua, ip: '10.9.9.9' });
  assert.equal(human() - before, 35, 'a keen fan is fine');
  for (let i = 0; i < 10; i++) db.logPageView({ path: `/album/fan-more${i}`, referrer: 'https://albumverse.com/', userAgent: ua, ip: '10.9.9.8' });
  for (let i = 0; i < 10; i++) db.logPageView({ path: `/artist/scrape${i}`, referrer: 'https://albumverse.com/', userAgent: ua, ip: '10.9.9.9' });
  assert.equal(human() - before, 10, 'past 40 the whole visitor stops counting');
});

test('stale iPhone IDs (e.g. iOS 17.0, never updated to 17.7) are bots; up-to-date ones are not', () => {
  const ip = (v) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1`;
  for (const v of ['17_0', '17_1', '16_3', '15_0', '12_5_7']) assert.equal(db.isBotTraffic(ip(v)), true, v);
  for (const v of ['17_7', '17_7_2', '16_7_10', '18_1', '26_1']) assert.equal(db.isBotTraffic(ip(v)), false, v);
});

test('one browser ID opening 20+ album/artist pages directly (no referrer) in a day is a bot', () => {
  const ua = NEW_CHROME;
  const before = human();
  // Real people: land from Google, then click around.
  for (let i = 0; i < 15; i++) db.logPageView({ path: `/album/g${i}`, referrer: 'https://www.google.com/', userAgent: ua, ip: `10.4.0.${i}` });
  for (let i = 0; i < 15; i++) db.logPageView({ path: `/artist/c${i}`, referrer: 'https://albumverse.com/album/x', userAgent: ua, ip: `10.4.1.${i}` });
  assert.equal(human() - before, 30);
  // A scraper on the same browser ID, rotating addresses, opening pages directly.
  for (let i = 0; i < 25; i++) db.logPageView({ path: `/album/d${i}`, userAgent: ua, ip: `10.5.0.${i}` });
  assert.equal(human() - before, 30, 'all its direct opens stop counting; the people stay');
});

test('one visitor hammering the same page (e.g. /search) 40+ times in a day is a bot', () => {
  const before = human();
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + (db.oldBrowserCutoffs().Chrome + 10) + '.0.0.0 Safari/537.36';
  // A real fan searching 12 times and opening a few pages stays human.
  for (let i = 0; i < 12; i++) db.logPageView({ path: '/search', query: `q${i}`, referrer: 'https://albumverse.com/', userAgent: MAC, ip: '198.51.100.7' });
  assert.equal(human() - before, 12);
  // A scraper firing 60 searches from one address.
  for (let i = 0; i < 60; i++) db.logPageView({ path: '/search', query: `s${i}`, userAgent: MAC, ip: '198.51.100.99' });
  assert.equal(human() - before, 12, 'all 60 stop counting, including the first 40');
  assert.equal(db.isBotTraffic(MAC, null, null, '198.51.100.99'), true);
  assert.equal(db.isBotTraffic(MAC, null, null, '198.51.100.7'), false);
});

test('cleanup removes only crawler views older than 14 days; human views stay', () => {
  const raw = db.default;
  const add = (isBot, ago) => raw.prepare("INSERT INTO page_views (path, is_bot, created_at) VALUES ('/prune-test', ?, datetime('now', ?))").run(isBot, ago);
  add(1, '-30 days'); add(1, '-20 days'); add(1, '-3 days'); add(0, '-30 days'); add(0, '-1 days');
  const left = () => raw.prepare("SELECT is_bot, COUNT(*) AS n FROM page_views WHERE path = '/prune-test' GROUP BY is_bot ORDER BY is_bot").all().map((r) => [r.is_bot, r.n]);
  assert.deepEqual(left(), [[0, 2], [1, 3]]);
  assert.equal(db.pruneOldBotViews(1), 1);   // batches: one at a time here
  assert.equal(db.pruneOldBotViews(5000), 1);
  assert.equal(db.pruneOldBotViews(5000), 0);
  assert.deepEqual(left(), [[0, 2], [1, 1]]); // both human views and the recent crawler view remain
});

test('a visitor whose every view that day came from an Albumverse page is a crawler', () => {
  const raw = db.default;
  const add = (visitor, referrer) => raw.prepare("INSERT INTO page_views (path, referrer, is_bot, visitor, created_at) VALUES ('/album/x', ?, 0, ?, datetime('now', '-1 hours'))").run(referrer, visitor);
  // crawler: internal links only
  add('crawl-1', 'https://albumverse.com/artist/a'); add('crawl-1', 'https://albumverse.com/album/b');
  // person: lands from Google, then clicks around
  add('person-1', 'https://www.google.com/'); add('person-1', 'https://albumverse.com/album/x');
  // person: typed the address, then clicked
  add('person-2', null); add('person-2', 'https://www.albumverse.com/');
  db.markInternalOnlyVisitors(raw.prepare("SELECT datetime('now', '-1 days') AS t").get().t);
  const bots = (v) => raw.prepare('SELECT SUM(is_bot) AS b, COUNT(*) AS n FROM page_views WHERE visitor = ?').get(v);
  assert.deepEqual({ ...bots('crawl-1') }, { b: 2, n: 2 });
  assert.equal(bots('person-1').b, 0);
  assert.equal(bots('person-2').b, 0);
});

test('Dec 2026 scraper: old Android Chrome (105-133) is a bot; current Android Chrome and MarkdownWorker', async () => {
  const cur = db.oldBrowserCutoffs().Chrome + 15; // roughly today's Chrome
  const android = v => `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v}.0.0.0 Mobile Safari/537.36`;
  assert.equal(db.isOldAndroidChrome(android(132)), true);
  assert.equal(db.isOldAndroidChrome(android(105)), true);
  assert.equal(db.isOldAndroidChrome(android(cur)), false);
  assert.equal(db.isOldAndroidChrome(android(cur - 10)), false, 'a few months behind is normal on phones');
  assert.equal(db.isOldAndroidChrome('Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0'), false);
  assert.equal(db.isBotTraffic(android(132), 'https://www.google.com/'), true);
  assert.equal(db.isBotTraffic(android(cur), 'https://www.google.com/'), false);
  assert.equal(db.isBotTraffic('MarkdownWorker/1.0'), true);
});

test('Dec 18 2026: ancient browser IDs, sitemap and spam referrers are bots; modern browsers are not', async () => {
  const ppc = 'Mozilla/5.0 (Macintosh; U; PPC Mac OS X; de-de) AppleWebKit/125.4 (KHTML, like Gecko) Safari/125.9';
  const xp = 'Mozilla/5.0 (Windows; U; Windows NT 5.1; en-US) AppleWebKit/528.8 (KHTML, like Gecko)';
  const modernMac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
  assert.equal(db.isAncientBrowser(ppc), true);
  assert.equal(db.isAncientBrowser(xp), true);
  assert.equal(db.isAncientBrowser(modernMac), false);
  assert.equal(db.isAncientBrowser(iphone), false);
  assert.equal(db.isBotTraffic(ppc, 'https://www.google.com/'), true);
  assert.equal(db.isBotTraffic(modernMac, 'https://albumverse.com/sitemaps/2.xml'), true);
  assert.equal(db.isBotTraffic(modernMac, 'https://www.aocr.org/'), true);
  assert.equal(db.isBotTraffic(modernMac, 'https://www.google.com/'), false);
  assert.equal(db.isBotTraffic(modernMac, 'https://albumverse.com/artist/abc'), false, 'real internal clicks still count');
});

// --- Same-page-all-day visitors (Dec 22 2026) ---



const REPEAT_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/400.0.0.0 Safari/537.36';
function fresh() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE page_views (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT, query TEXT, referrer TEXT,
    user_agent TEXT, visitor TEXT, is_bot INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  const ins = db.prepare('INSERT INTO page_views (path, user_agent, visitor, referrer, created_at) VALUES (?, ?, ?, ?, ?)');
  return { db, view: (visitor, p, n, ref = null) => { for (let i = 0; i < n; i++) ins.run(p, REPEAT_UA, visitor, ref, '2026-12-22 12:00:00'); } };
}
const SINCE = '2026-12-21 00:00:00';
const flagged = (db, visitor) => {
  const ids = findBotRowIds(db, SINCE);
  return db.prepare('SELECT id FROM page_views WHERE visitor = ?').all(visitor).every((r) => ids.has(r.id));
};

test('one page opened all day is a bot', () => {
  const { db, view } = fresh();
  view('a', '/artist/x', 13);
  assert.equal(flagged(db, 'a'), true);
});

test('lots of views over a handful of pages is a bot', () => {
  const { db, view } = fresh();
  for (const p of ['/album/1', '/album/2', '/album/3', '/album/4']) view('b', p, 8); // 32 views, 4 pages
  assert.equal(flagged(db, 'b'), true);
});

test('a real reader moving around the site is not', () => {
  const { db, view } = fresh();
  for (let i = 0; i < 15; i++) view('c', `/album/${i}`, i < 3 ? 2 : 1, 'https://www.google.com/');
  assert.equal(flagged(db, 'c'), false);
});

test('one visitor loading /search 31 times in a day is a bot', () => {
  const { db, view } = fresh();
  view('e', '/search', 31);
  assert.equal(flagged(db, 'e'), true);
});

test('many searches alone do not trip it', () => {
  const { db, view } = fresh();
  view('d', '/search', 18, 'https://www.google.com/');
  view('d', '/album/1', 2, 'https://www.google.com/');
  assert.equal(flagged(db, 'd'), false);
});
