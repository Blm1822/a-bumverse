// Bot-traffic rules, shared by the website (db.js) and the background
// re-check thread (botWorker.js). Nothing here opens the database or runs on
// import: findBotRowIds takes a connection and only reads.

// Search engines, social-share unfurlers, SEO crawlers, and scripts - "bot"
// is a deliberately broad, case-insensitive net since this only powers
// analytics/popularity signals, not any access control. No user-agent at
// all is unusual for a real browser (default curl/wget/most scripts either
// send none or an obviously non-browser one), so treat that as bot too.
// The search engines that send visitors. They're still bots for the
// analytics, but the site never turns them away for being busy or fast
// (Dec 29 2026: Search Console showed 12,900 album and artist pages that
// Google couldn't fetch because the busy valve answered 503).
export const SEARCH_ENGINE_UA_RE = /Googlebot|Google-InspectionTool|GoogleOther|Storebot-Google|bingbot|DuckDuckBot|Applebot|YandexBot/i;
export const isSearchEngine = (ua) => SEARCH_ENGINE_UA_RE.test(String(ua || ''));

export const BOT_UA_RE = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|telegrambot|discordbot|headless|python-requests|scrapy|ahrefs|semrush|mj12bot|dotbot|petalbot|bytespider|ia_archiver|markdownworker|curl\/|wget\/|go-http-client|node-fetch|axios\//i;

// Vulnerability/plugin scanners routinely spoof an ordinary browser user-agent
// to slip past UA-based filtering, but they give themselves away through the
// paths they probe for - this app has no WordPress, PHP, or admin panel of any
// kind, so a referrer naming one of those could never come from a real click
// within the site; it's the scanner's own request trail leaking through.
export const BOT_REFERRER_RE = /wp-(admin|content|login|json|includes|sitemap)|xmlrpc\.php|phpmyadmin|\.env$|wordpress/i;
// Dec 2026: crawlers that read our sitemap files and then open the pages pass
// the sitemap as the referrer (no person clicks a link inside an XML file), and
// a radiology association's site sent "138 visitors" to a music database.
export const SPAM_REFERRER_RE = /^https?:\/\/(www\.)?albumverse\.com\/sitemap|\.xml(\?|$)|^https?:\/\/(www\.)?aocr\.org\//i;

// Browser IDs from before ~2011 that no real visitor sends today: PowerPC Macs,
// the old "; U;" security marker, WebKit before 534, Windows XP (NT 5.x).
// Dec 15-18 2026: thousands of views a day from rotating IDs like
// "Macintosh; U; PPC Mac OS X; de-de) AppleWebKit/125.4 ... Safari/125.9".
export function isAncientBrowser(ua) {
  if (!ua) return false;
  if (/\bPPC\b|PowerPC|; U;|Windows NT 5\./.test(ua)) return true;
  const wk = ua.match(/AppleWebKit\/(\d+)/);
  return !!wk && Number(wk[1]) < 534;
}

// Desktop browsers update themselves; a desktop Chrome, Edge or Firefox about
// a year out of date, or a desktop Safari older than 17.6, is almost always a
// scraper wearing an old, copied browser ID. The cutoff moves with time
// (Chrome and Firefox ship a new major version every 4 weeks), so it never
// needs bumping by hand. Nov 2026 scrapers used Chrome 125-135, Firefox 128 and
// Safari 17.0-17.2 at ~90 distinct pages each. Phones are left alone: older
// phones can get stuck on old versions for real.
const FOUR_WEEKS = 28 * 864e5;
const versionNow = (base, since, now) => base + Math.floor((now - Date.parse(since)) / FOUR_WEEKS);
export function oldBrowserCutoffs(now = Date.now()) {
  const chrome = versionNow(120, '2023-12-05', now) - 15; // ~1 year back (Chrome skips a release now and then)
  const firefox = versionNow(121, '2023-12-19', now) - 15;
  return { Chrome: chrome, Edg: chrome, Firefox: firefox };
}
// Firefox long-term-support releases some Linux/work machines legitimately run.
const FIREFOX_ESR = new Set([140, 153]);
// iPhones: every phone that got iOS 15, 16 or 17 can update to at least 15.7,
// 16.7 and 17.7, so a phone still reporting e.g. "iPhone OS 17_0" is almost
// always a copied browser ID (Nov 2026: iOS 17.0/17.1 at ~80 pages a day).
export function isStaleIPhone(ua) {
  const m = ua && ua.match(/iPhone OS (\d+)_(\d+)/);
  if (!m) return false;
  const [maj, min] = [Number(m[1]), Number(m[2])];
  return maj < 15 || (maj <= 17 && min < 7);
}

// Android Chrome updates itself from the Play Store too. Dec 14-15 2026: a
// scraper using Android Chrome 105-133 (current was ~156), arriving with a
// google.com referrer so it counted as search traffic, read 100-470 different
// pages per browser ID across many addresses. Phones get a wider margin than
// desktops (~20 versions, about 1.5 years) because some do lag behind.
export function isOldAndroidChrome(ua, now = Date.now()) {
  if (!ua || !/Android/.test(ua) || /Firefox/.test(ua)) return false;
  const m = ua.match(/Chrome\/(\d+)\./);
  return !!m && Number(m[1]) < oldBrowserCutoffs(now).Chrome + 15 - 20;
}

// Any browser ID that is very likely copied: old desktop browsers, stale
// iPhones, old Android Chrome.
export function isOldBrowser(ua, now = Date.now()) {
  return isAncientBrowser(ua) || isOldDesktopBrowser(ua, now) || isOldAndroidChrome(ua, now);
}

export function isOldDesktopBrowser(ua, now = Date.now()) {
  if (isStaleIPhone(ua)) return true;
  if (!ua || /Mobile|Android|iPhone|iPad/i.test(ua)) return false;
  if (!/Windows NT|Macintosh|X11|Linux x86_64/.test(ua)) return false;
  for (const [name, min] of Object.entries(oldBrowserCutoffs(now))) {
    const m = ua.match(new RegExp(`${name}\\/(\\d+)\\.`));
    if (m && Number(m[1]) < min && !(name === 'Firefox' && FIREFOX_ESR.has(Number(m[1])))) return true;
  }
  // Desktop Safari: "Version/17.0 Safari/..." (Chrome and Firefox don't send "Version/").
  const saf = !/Chrome|Chromium|Firefox|Edg/.test(ua) && ua.match(/Version\/(\d+)\.(\d+)[^ ]* Safari\//);
  if (saf) {
    const [maj, min] = [Number(saf[1]), Number(saf[2])];
    if (maj < 17 || (maj === 17 && min < 6)) return true;
  }
  return false;
}

// Forged referrers: real browsers always end an address-only referrer with
// "/" ("https://www.google.com/"), so any referrer that is a bare address
// with nothing after it ("https://www.google.com", "https://albumverse.com")
// is made up. And the site only serves https, so "http://albumverse.com…"
// never comes from a real click either.
export const FAKE_SELF_REFERRER_RE = /^http:\/\/(www\.)?albumverse\.com(\/|$)|^https?:\/\/[^/?#]+$/i;

// "{search_term_string}" is the placeholder in the site's search markup for
// Google; only bots try it literally.
export const TEMPLATE_QUERY_RE = /\{search_term_string\}/i;

export function isBotRequest(ua, referrer, query = null) {
  return !ua || BOT_UA_RE.test(ua) || (!!referrer && (BOT_REFERRER_RE.test(referrer) || FAKE_SELF_REFERRER_RE.test(referrer) || SPAM_REFERRER_RE.test(referrer)))
    || isOldBrowser(ua) || (!!query && TEMPLATE_QUERY_RE.test(String(query)));
}

// One visitor (address + browser ID) opening this many different pages in a
// day is a scraper; credit-hopping fans stay well under it. Rows from before
// visitor ids existed are judged per browser ID, which many real people share,
// so that older check keeps the higher bar.
export const BOT_DISTINCT_PATHS_PER_DAY = 40;
export const BOT_DISTINCT_PATHS_PER_UA_DAY = 100;
// The other scraper shape: hammering the same page (often /search with a new
// query each time) hundreds of times. No person opens one page 40+ times in a
// day or makes 150+ page views in a day (rule added Nov 30 2026).
export const BOT_SAME_PATH_PER_DAY = 40;
export const BOT_VIEWS_PER_DAY = 150;
// Direct album/artist opens (no referrer) per browser ID and day (Nov 2026).
export const DIRECT_DEEP_PER_UA_DAY = 20;
// Only the last 2 days are re-checked: older views were judged on earlier passes,
// and scanning the whole history every 15 minutes froze the site (Dec 5 2026).
export const RECHECK_DAYS = 2;
// A visitor whose every view that day came from an Albumverse page is a crawler
// walking the site's links (Dec 1-3 2026: 10-15k such views a day counted as people).
const INTERNAL_REF_SQL = "(referrer LIKE 'https://albumverse.com%' OR referrer LIKE 'https://www.albumverse.com%')";

// The ids of stored page views since `since` that the rules say are bots.
// Read-only, so it can run on a background thread with its own connection.
// One exact browser ID reading more than HEAVY_UA_PAGES different pages in a
// day, across any number of addresses. Dec 2026: "Windows ... Chrome/146"
// read 329 different pages in 2 days from rotating addresses, about 10 pages
// each, so the per-visitor limits never fired. Real readers share browser IDs
// too, but at Albumverse's size no real ID comes near this; raise it if real
// traffic ever grows into the thousands a day.
export const HEAVY_UA_PAGES = 150;
function addHeavyUserAgents(ids, q, since) {
  const heavy = q(`SELECT user_agent, substr(created_at, 1, 10) AS day FROM page_views
    WHERE created_at >= ? AND is_bot = 0 AND user_agent IS NOT NULL
    GROUP BY user_agent, day HAVING COUNT(DISTINCT path) > ?`, since, HEAVY_UA_PAGES);
  for (const h of heavy) {
    for (const r of q(`SELECT id FROM page_views WHERE is_bot = 0 AND user_agent = ? AND substr(created_at, 1, 10) = ?`, h.user_agent, h.day)) ids.add(r.id);
  }
}

// The "same page all day" shape (Dec 22 2026): Mac "Edg/148" visitors opening
// one to four pages 22-31 times in a day, all direct. People move around the
// site; they don't reload one page every few minutes. Per visitor and day,
// leaving /search out (a real person can run many searches):
//  - one page opened more than REPEAT_SAME_PAGE times, or
//  - REPEAT_MIN_VIEWS+ views averaging REPEAT_VIEWS_PER_PAGE+ views per page.
export const REPEAT_SAME_PAGE = 12;
export const REPEAT_MIN_VIEWS = 20;
export const REPEAT_VIEWS_PER_PAGE = 5;
// Dec 26 2026: the same Mac "Edg/148" visitors were still top of "busiest
// direct visitors" at 31 views of ONE page - /search with a new query each
// time, which the rule above left out. Searches get a higher bar of their own.
export const REPEAT_SEARCH_PAGE = 20;
function addRepeatVisitors(ids, q, since) {
  const rows = q(`SELECT p.id FROM page_views p JOIN (
      SELECT visitor, day FROM (
        SELECT visitor, date(created_at) AS day, path, COUNT(*) AS n FROM page_views
        WHERE created_at >= ? AND is_bot = 0 AND visitor IS NOT NULL
        GROUP BY visitor, day, path
      ) GROUP BY visitor, day
      HAVING MAX(CASE WHEN path != '/search' THEN n END) > ?
        OR MAX(CASE WHEN path = '/search' THEN n END) > ?
        OR (SUM(CASE WHEN path != '/search' THEN n ELSE 0 END) >= ?
            AND SUM(CASE WHEN path != '/search' THEN n ELSE 0 END) >= ? * SUM(CASE WHEN path != '/search' THEN 1 ELSE 0 END))
    ) v ON p.visitor = v.visitor AND date(p.created_at) = v.day
    WHERE p.created_at >= ? AND p.is_bot = 0`,
    since, REPEAT_SAME_PAGE, REPEAT_SEARCH_PAGE, REPEAT_MIN_VIEWS, REPEAT_VIEWS_PER_PAGE, since);
  for (const r of rows) ids.add(r.id);
}

export function findBotRowIds(db, since, { only } = {}) {
  const ids = new Set();
  const add = (rows) => { for (const r of rows) ids.add(r.id); };
  const q = (sql, ...a) => db.prepare(sql).all(...a);
  // One-time look further back with only the per-view rules (old browser IDs):
  // the visitor-count rules above assume a 2-day window.
  if (only === 'oldbrowser') {
    for (const r of q('SELECT id, user_agent, referrer, created_at FROM page_views WHERE created_at >= ? AND is_bot = 0', since)) {
      if (isOldBrowser(r.user_agent, Date.parse(`${r.created_at}Z`) || Date.now()) || (r.referrer && SPAM_REFERRER_RE.test(r.referrer))) ids.add(r.id);
    }
    addHeavyUserAgents(ids, q, since);
    addRepeatVisitors(ids, q, since);
    return ids;
  }
  if (only !== 'internal') {
    // Visitors who opened too many different pages, too many pages, or one page too often.
    add(q(`SELECT p.id FROM page_views p JOIN (
        SELECT visitor FROM page_views WHERE created_at >= ? AND is_bot = 0 AND visitor IS NOT NULL GROUP BY visitor HAVING COUNT(DISTINCT path) > ? OR COUNT(*) > ?
        UNION SELECT visitor FROM page_views WHERE created_at >= ? AND is_bot = 0 AND visitor IS NOT NULL GROUP BY visitor, path HAVING COUNT(*) > ?
      ) v ON p.visitor = v.visitor WHERE p.is_bot = 0`,
      since, BOT_DISTINCT_PATHS_PER_DAY, BOT_VIEWS_PER_DAY, since, BOT_SAME_PATH_PER_DAY));
    // Older rows (no visitor id): by browser ID and day.
    add(q(`SELECT p.id FROM page_views p JOIN (
        SELECT user_agent AS ua, date(created_at) AS day FROM page_views
        WHERE created_at >= ? AND is_bot = 0 AND user_agent IS NOT NULL AND visitor IS NULL
        GROUP BY user_agent, day HAVING COUNT(DISTINCT path) > ?
      ) v ON p.user_agent = v.ua AND date(p.created_at) = v.day
      WHERE p.created_at >= ? AND p.is_bot = 0 AND p.visitor IS NULL`, since, BOT_DISTINCT_PATHS_PER_UA_DAY, since));
    // Direct album/artist opens, per browser ID and day.
    add(q(`SELECT p.id FROM page_views p JOIN (
        SELECT user_agent AS ua, date(created_at) AS day FROM page_views
        WHERE created_at >= ? AND is_bot = 0 AND user_agent IS NOT NULL AND referrer IS NULL AND (path LIKE '/album/%' OR path LIKE '/artist/%')
        GROUP BY user_agent, day HAVING COUNT(DISTINCT path) > ?
      ) v ON p.user_agent = v.ua AND date(p.created_at) = v.day
      WHERE p.created_at >= ? AND p.is_bot = 0 AND p.referrer IS NULL AND (p.path LIKE '/album/%' OR p.path LIKE '/artist/%')`,
      since, DIRECT_DEEP_PER_UA_DAY, since));
    // Old browser IDs, forged referrers and template searches, judged by each view's date.
    for (const r of q('SELECT id, user_agent, referrer, query, created_at FROM page_views WHERE created_at >= ? AND is_bot = 0', since)) {
      const at = Date.parse(`${r.created_at}Z`) || Date.now();
      if (isOldBrowser(r.user_agent, at) || (r.referrer && (FAKE_SELF_REFERRER_RE.test(r.referrer) || SPAM_REFERRER_RE.test(r.referrer))) || (r.query && TEMPLATE_QUERY_RE.test(r.query))) ids.add(r.id);
    }
    addHeavyUserAgents(ids, q, since);
    addRepeatVisitors(ids, q, since);
  }
  // Visitors whose every view that day came from an Albumverse page.
  add(q(`SELECT p.id FROM page_views p JOIN (
      SELECT visitor, date(created_at) AS day FROM page_views
      WHERE created_at >= ? AND is_bot = 0 AND visitor IS NOT NULL
      GROUP BY visitor, day HAVING SUM(CASE WHEN ${INTERNAL_REF_SQL} THEN 1 ELSE 0 END) = COUNT(*)
    ) v ON p.visitor = v.visitor AND date(p.created_at) = v.day
    WHERE p.created_at >= ? AND p.is_bot = 0`, since, since));
  return ids;
}
