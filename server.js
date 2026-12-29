import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { searchLocal, countSearchLocal, getAlbumLocal, albumExists, upsertArtist, upsertAlbum, setAlbumCredits, markEnriched, markSongCredits, stats, recentlyAdded, listArtists, getArtistLocal, setArtistBio, sitemapAlbums, sitemapArtists, logPageView, analyticsSummary, featuredArtist, trendingSearches, decadeCounts, albumsByDecade, countAlbumsByDecade, listArtistsPage, countArtistsWithAlbums, recentlyAddedPage, genreCounts, albumsByGenre, similarAlbums, similarArtists, randomAlbumId, trendingAlbums, topRatedAlbums, createUser, getUserByUsername, createSession, getSessionUser, deleteSession, upsertReview, deleteReview, getUserReviewForAlbum, albumRatingSummary, getReviewsForAlbum, countReviewsForAlbum, getPublicUser, getReviewsByUser, countReviewsByUser, recentReviews, onThisDayAlbums, countOnThisDayAlbums, inMemoriam, countInMemoriam, updatePasswordHash, setRecoveryCodeHash, deleteSessionsForUser, deleteOtherSessionsForUser, addToWatchlist, removeFromWatchlist, isInWatchlist, getWatchlistAlbums, countWatchlistAlbums, getWatchlistArtists, countWatchlistArtists, getAppState, setAppState, findArtistsByName, logEvent, goalSummary, getPersonCredits, creditsFetchedAt, findArtistByExactName, searchPeople, collaboratorsFor, artistIdsByExactNames, browsePeople, countPeople, PEOPLE_ROLES, songsForPerson, isBotTraffic, reclassifyBotTraffic, runningSql, markBotBatch, markTemplateSearchEvents, botRecheckSince, directBreakdown, sitemapSongs, outreachCandidates, shareCounts as db_shareCounts } from './db.js';
import { buildHome } from './home.js';
import { personCard, badgeSvg } from './cards.js';
import { summarizeCredits, creditsDescription, creditsTitle, creditsHtml, personSummary, personTitle, personDescription, personHtml, personCreditGroups, knownFor, songHasPage, songTitle, songDescription, songHtml } from './credits.js';
import { searchReleaseGroups, searchAlbumsByTitle, getAlbumDetail, searchArtist, mbFetch } from './mb.js';
import { importNotableDeaths } from './notableDeaths.js';
import { prioritizePerson, startPersonEnricher } from './personCredits.js';
import { importAlbum, prioritizeAlbum, startSongCreditsRefresh } from './trackCredits.js';
import { rankAlbums, hasStrongMatch, matchScore, publicAlbum } from './searchRank.js';
import { getUpcomingShows } from './seatgeek.js';
import { searchSetlists } from './setlistfm.js';
import { startSocialPoster } from './socialPoster.js';
import { fork } from 'node:child_process';
import { buildDailyShort, startYoutubePoster, renderShort, tributeScript, alreadyTributed, claimTribute, releaseTribute, recordShortPosted } from './youtubeShort.js';
import { setArtistLifespan, artistAlbumCoversForRetrospective, artistImages, isBotRequest, pruneOldBotViews, backfillInternalOnlyOnce } from './db.js';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { isSearchEngine } from './botRules.js';
import { startWikidataDeathCheck, checkForDeaths } from './wikidataDeaths.js';
import { uploadShort } from './youtube.js';
import { getArtistBio, looksMusical } from './wiki.js';
import { hashPassword, verifyPassword, generateSessionToken, generateRecoveryCode, hashRecoveryCode, verifyRecoveryCode } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
const indexHtmlPath = path.join(__dirname, 'public', 'index.html');

// Deploys replace the whole running container, which kills any detached bulk-import
// process from a previous deploy. Rather than depending on someone manually
// re-launching it over SSH, resume the seed imports automatically on every boot
// until they've fully finished at least once - the import script is idempotent
// (skips albums already saved), so a resumed run is cheap for most artists. Only
// runs when DATA_DIR is set (i.e. against a real persistent volume) so local dev
// doesn't auto-hammer MusicBrainz.
//
// "Cheap once mostly in" isn't true for classical composers, though: MusicBrainz
// treats every orchestra's every recording of the same work as its own
// release-group (scripts/import.js's own comment notes Bach alone matches
// ~5,000), so unlike a band with a fixed, exhaustible catalog, every re-run adds
// up to another --max-per-artist (40) *new* albums for each of them, forever -
// which is what silently made the catalog (and, worse, the social posters' picks
// before they started excluding classical - see socialPoster.js) skew far more
// classical than the curated artist list itself ever intended. So this now
// tracks completion per file (app_state's 'seed_import_done:<filename>' keys,
// via getAppState/setAppState in db.js) and skips any file that's already
// finished once, rather than skipping the whole chain - a file being added
// later (as long as it's new content, e.g. a fresh round appended to the list
// below rather than edits to an already-completed one) still gets picked up on
// the next boot instead of needing the classical-heavy files to re-run too.
// FORMER_SEED_DONE_KEY is a one-time migration for anyone who already has the
// old all-or-nothing 'seed_imports_done' flag set from before this became
// per-file: it's treated as every file in FILES_COVERED_BY_FORMER_FLAG being
// individually done, so switching schemes doesn't force a one-time re-run of
// exactly the files that flag was added to stop re-running.
//
// Runs the seed files one at a time, not in parallel - two simultaneous import
// processes each pacing their own MusicBrainz calls at ~1.3s meant real live
// visitor searches were getting starved (observed 90s+ hangs on first-time
// album lookups while both were running). One background stream leaves the
// rest of MusicBrainz's budget for actual traffic.
//
// Once every seed file is caught up, the chain moves on to scripts/backfill.js
// (genre/Discogs data for albums saved before that enrichment existed) and then
// scripts/backfill-lifespan.js (artist type/birth/death, for "In Memoriam").
// Those two keep running/rescheduling on every boot regardless of the seed-import
// flag above - unlike the seed artist list, they operate on whatever's actually
// in the library and have no unbounded-growth failure mode of their own. On a
// large library these can each run for a very long time (same order of
// magnitude as the initial import), which is fine: it's one background stream,
// still never in parallel with the seed imports above, and it just resumes
// wherever it left off on the next deploy restart.
//
// backfill-lifespan.js also periodically re-checks already-checked living
// artists now (see LIFESPAN_RECHECK_DAYS in db.js), not just never-checked
// ones - MusicBrainz's crowd-edited data can record a death weeks after the
// fact, and without a re-check an artist gets looked at once and then never
// again, so In Memoriam would just silently miss any death that happened
// after that one check. Rescheduling this same script to run again a day
// after it finishes is what actually makes that periodic re-check take
// effect in practice, rather than depending on how often the app happens to
// get redeployed - and running it as one self-rescheduling stream (never a
// second one kicked off before the first exits) keeps the same "never two
// concurrent MusicBrainz consumers" property as the rest of this chain.
const LIFESPAN_RECHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const FORMER_SEED_DONE_KEY = 'seed_imports_done'; // pre-per-file migration flag, see comment above
const FILES_COVERED_BY_FORMER_FLAG = ['artists.txt', 'artists_expansion.txt', 'artists_expansion_2.txt', 'artists_expansion_3.txt'];
const seedFileDoneKey = (file) => `seed_import_done:${file}`;

function isSeedFileDone(file) {
  if (getAppState(seedFileDoneKey(file)) === 'true') return true;
  return getAppState(FORMER_SEED_DONE_KEY) === 'true' && FILES_COVERED_BY_FORMER_FLAG.includes(file);
}

function launchSeedImports() {
  if (!process.env.DATA_DIR) return;
  const files = [...FILES_COVERED_BY_FORMER_FLAG, 'artists_expansion_4.txt', 'artists_expansion_5.txt'];

  function runScript(args, onExit) {
    const child = spawn('node', args, { cwd: __dirname, stdio: 'inherit' });
    child.on('error', (err) => console.error(`background job (${args.join(' ')}) failed to start:`, err.message));
    child.on('exit', onExit);
  }

  function runLifespanBackfillLoop() {
    runScript(['scripts/backfill-lifespan.js'], () => {
      setTimeout(runLifespanBackfillLoop, LIFESPAN_RECHECK_INTERVAL_MS).unref();
    });
  }

  function runBackfillChain() {
    runScript(['scripts/backfill.js'], runLifespanBackfillLoop);
  }

  function runNext(i) {
    if (i >= files.length) {
      runBackfillChain();
      return;
    }
    const file = files[i];
    if (isSeedFileDone(file)) {
      runNext(i + 1);
      return;
    }
    runScript(['scripts/import.js', '--file', file], () => {
      setAppState(seedFileDoneKey(file), 'true');
      runNext(i + 1);
    });
  }

  runNext(0);
}

const LOCAL_RESULT_FLOOR = 6; // below this, also ask MusicBrainz live and merge in what we're missing
const MBID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

app.set('trust proxy', 1); // needed for correct client IPs behind Railway's proxy

// ---- Load protection (Dec 5 2026: a crawler asking for several artist/album
// pages a second kept the CPU pinned and real visitors got timeouts) ----
// How far behind the server is running right now, in ms (90th percentile of
// the last few seconds).
const loopDelay = monitorEventLoopDelay({ resolution: 50 });
loopDelay.enable();
// Watchdog: a separate thread notices when this thread stops responding and
// says so in the log while it's happening (the slow-SQL and "slow:" lines
// name the cause once it ends).
{
  const beat = new Int32Array(new SharedArrayBuffer(4));
  setInterval(() => { Atomics.store(beat, 0, Math.floor(Date.now() / 1000) % 2147483647); }, 500).unref();
  const dog = new Worker(`
    const { workerData } = require('node:worker_threads');
    const fs = require('node:fs');
    const beat = new Int32Array(workerData.beat);
    const sql = new Uint8Array(workerData.sql);
    setInterval(() => {
      const last = Atomics.load(beat, 0);
      const stuck = Math.floor(Date.now() / 1000) % 2147483647 - last;
      if (!last || stuck < 5) return;
      const end = sql.indexOf(0);
      const running = Buffer.from(sql.slice(0, end < 0 ? sql.length : end)).toString();
      // writeSync to stdout directly: a worker's console.log goes through the stuck thread
      fs.writeSync(1, 'watchdog: site thread stuck for ' + stuck + 's' + (running ? ' in SQL: ' + running : ' (not in SQL: JavaScript work)') + '\\n');
    }, 5000);
  `, { eval: true, workerData: { beat: beat.buffer, sql: runningSql.buffer } });
  dog.unref();
}
let lagMs = 0;
// Times a piece of work that runs on the site's only thread and logs it when it
// holds everything up, so a freeze in the logs names its cause.
function timed(name, fn) {
  const t0 = Date.now();
  try { return fn(); } finally {
    const ms = Date.now() - t0;
    if (ms > 1500) console.log(`slow: ${name} held the site for ${(ms / 1000).toFixed(1)}s`);
  }
}
setInterval(() => { lagMs = loopDelay.percentile(90) / 1e6; loopDelay.reset(); }, 2000).unref();

const PAGE_RE = /^\/(artist|album|song|person|people|genre|decade|user)\//;
const SHED_BOTS_AT_MS = 300;    // busy: crawlers wait, people still get through
const SHED_ALL_AT_MS = 3000;    // swamped: only the home page and the app shell
let shedCount = 0;
// Old crawler rows: 5,000 every 20 seconds while there's a backlog, then a
// check every 10 minutes (see pruneOldBotViews).
(function pruneLoop() {
  let removed = 0;
  try { removed = timed('crawler cleanup', () => pruneOldBotViews(5000)); } catch (e) { console.log('prune: failed: ' + e.message); }
  if (removed) console.log(`prune: removed ${removed} old crawler page views`);
  setTimeout(pruneLoop, removed === 5000 ? 20000 : 10 * 60 * 1000).unref();
})();
setInterval(() => { if (shedCount) console.log(`load: turned away ${shedCount} page requests in the last minute (lag ${Math.round(lagMs)}ms)`); shedCount = 0; }, 60000).unref();

app.use((req, res, next) => {
  // The visitor gave up while this request waited its turn: don't build a page nobody will see.
  if (req.socket?.destroyed) return;
  if (req.method !== 'GET' || !PAGE_RE.test(req.path)) return next();
  // Search engines are served like people: turning Google away is how pages drop out of search.
  const searchEngine = isSearchEngine(req.get('user-agent'));
  const crawler = !searchEngine && (isBotRequest(req.get('user-agent'), req.get('referer')) || (!req.get('referer') && !req.headers.cookie));
  if (lagMs > SHED_ALL_AT_MS || (crawler && lagMs > SHED_BOTS_AT_MS)) {
    shedCount++;
    res.set('Retry-After', '120');
    return res.status(503).type('text').send('Albumverse is busy. Please try again in a couple of minutes.');
  }
  next();
});

// One address asking for more than a page every 2 seconds, sustained, is a scraper.
app.use(rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method !== 'GET' || !PAGE_RE.test(req.path) || isSearchEngine(req.get('user-agent')),
  message: 'Too many pages too fast. Please slow down and try again in a minute.',
}));

// Every request that can fall through to a live MusicBrainz lookup (search misses,
// unknown album ids) burns our shared ~1 req/sec MusicBrainz budget - throttle
// per-IP so one visitor (bot or not) can't starve everyone else's funnel lookups.
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests - slow down a bit and try again.' },
});

function logView(req, extraQuery) {
  try {
    logPageView({
      path: req.path,
      // keep a ?ref= tag (e.g. ref=yt from YouTube links) even on routes that log no query
      query: extraQuery !== undefined && extraQuery !== null ? extraQuery
        : req.query.ref ? JSON.stringify({ ref: String(req.query.ref).slice(0, 20) })
        : extraQuery === null ? null
        : (Object.keys(req.query).length ? JSON.stringify(req.query) : null),
      referrer: req.get('referer') || null,
      userAgent: req.get('user-agent') || null,
      ip: req.ip || null,
    });
  } catch (err) {
    console.error('page view logging failed', err.message);
  }
}

// Explicit home route, placed before express.static, so we can log the view -
// static's automatic "/" -> index.html serving would otherwise short-circuit
// before any of our own code runs.
app.get('/', (req, res) => {
  logView(req, null);
  // Previously served the static index.html untouched - meaning the single
  // most commonly shared URL on the whole site had zero og:/twitter: tags
  // at all (a link to any album/artist page at least got a title, description
  // and cover image; the homepage got a blank, imageless card on Facebook/
  // Twitter/etc, exactly the kind of thing that hurts click-through on a
  // share like the one that drove this month's real traffic spike). Reusing
  // the same featured-artist pick that's already shown on the page itself as
  // the share image, so anyone posting a bare link still gets something with
  // a real photo instead of nothing.
  const featured = featuredArtist();
  res.send(renderIndexWithMeta(req, {
    description: 'The music database - search albums, see who wrote and performed every track, and browse by artist.',
    image: featured && featured.imageUrl,
    jsonLd: websiteJsonLd(req),
  }));
});

// no-cache (not no-store) - browsers still revalidate via ETag so unchanged
// files serve a cheap 304, but a deploy's new JS/CSS is never served stale.
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));
app.use(express.json());
app.use('/api/', apiLimiter);

// --- Accounts: a hand-rolled cookie session, not a library (express-session
// et al.), since the project already leans on nothing-but-express+node:crypto
// for the analytics Basic Auth above - this is the same pattern applied to
// visitor accounts. res.cookie()/res.clearCookie() are native Express, so the
// only thing missing is reading an incoming Cookie header back out, hence the
// small parser below instead of adding cookie-parser as a dependency. ---

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const key = part.slice(0, i).trim();
    if (key) out[key] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionCookieOptions(req) {
  return { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_TTL_MS, path: '/' };
}

// Every request gets a cheap, indexed session lookup so req.user is available
// wherever it's needed (review posting, the /api/auth/me check) without every
// route re-parsing cookies itself.
app.use((req, res, next) => {
  const token = parseCookies(req).av_session;
  req.user = token ? getSessionUser(token) : null;
  next();
});

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

function validatePassword(password) {
  if (!password || password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 200) return 'Password is too long.';
  return null;
}

function validateSignup(username, password) {
  if (!USERNAME_RE.test(username || '')) {
    return 'Username must be 3-20 characters: letters, numbers, underscore only.';
  }
  return validatePassword(password);
}

// Tighter than the general apiLimiter (which is really about not starving
// MusicBrainz) - this specifically bounds password-guessing attempts per IP.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts - try again in a few minutes.' },
});

app.post('/api/auth/signup', authLimiter, (req, res) => {
  const { username, password } = req.body || {};
  const error = validateSignup(username, password);
  if (error) return res.status(400).json({ error });
  if (getUserByUsername(username)) return res.status(409).json({ error: 'That username is already taken.' });

  const recoveryCode = generateRecoveryCode();
  const userId = createUser(username, hashPassword(password), hashRecoveryCode(recoveryCode));
  const token = generateSessionToken();
  createSession(userId, token, SESSION_TTL_MS);
  res.cookie('av_session', token, sessionCookieOptions(req));
  // recoveryCode is only ever sent here (and on reset/regenerate below) -
  // it's not stored anywhere retrievable, only its hash, so this is the
  // visitor's one chance to see and save it.
  res.json({ id: userId, username, recoveryCode });
});

app.post('/api/auth/login', authLimiter, (req, res) => {
  const { username, password } = req.body || {};
  const user = getUserByUsername(username || '');
  if (!user || !verifyPassword(password || '', user.password_hash)) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  const token = generateSessionToken();
  createSession(user.id, token, SESSION_TTL_MS);
  res.cookie('av_session', token, sessionCookieOptions(req));
  res.json({ id: user.id, username: user.username });
});

// No email to send a reset link through, so the recovery code from signup
// (or the last regenerate) is the proof of ownership instead. Success
// rotates the code (single-use, like backup 2FA codes) and signs out every
// other session for this account, same as a "someone reset your password"
// security posture would - deliberately doesn't set a new session cookie
// itself, so a recovered account still has to sign in explicitly afterward.
app.post('/api/auth/reset-password', authLimiter, (req, res) => {
  const { username, recoveryCode, newPassword } = req.body || {};
  const error = validatePassword(newPassword);
  if (error) return res.status(400).json({ error });

  const user = getUserByUsername(username || '');
  if (!user || !verifyRecoveryCode(recoveryCode || '', user.recovery_code_hash)) {
    return res.status(401).json({ error: 'Invalid username or recovery code.' });
  }

  updatePasswordHash(user.id, hashPassword(newPassword));
  deleteSessionsForUser(user.id);
  const newRecoveryCode = generateRecoveryCode();
  setRecoveryCodeHash(user.id, hashRecoveryCode(newRecoveryCode));
  res.json({ ok: true, recoveryCode: newRecoveryCode });
});

// Lets an already-signed-in visitor get a fresh code - either because they
// lost the original, or (for accounts created before recovery codes
// existed) because they never had one to begin with.
app.post('/api/auth/recovery-code/regenerate', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Sign in required.' });
  const recoveryCode = generateRecoveryCode();
  setRecoveryCodeHash(req.user.id, hashRecoveryCode(recoveryCode));
  res.json({ recoveryCode });
});

// The normal, "I just want to rotate my password" path - separate from
// /api/auth/reset-password, which exists for when you're locked out
// entirely. This one proves identity with the current password (not a
// recovery code) and, unlike a reset, leaves the session making the change
// signed in rather than clearing every session.
app.post('/api/auth/change-password', authLimiter, (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Sign in required.' });
  const { currentPassword, newPassword } = req.body || {};
  const error = validatePassword(newPassword);
  if (error) return res.status(400).json({ error });

  const user = getUserByUsername(req.user.username);
  if (!verifyPassword(currentPassword || '', user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }

  updatePasswordHash(user.id, hashPassword(newPassword));
  const currentToken = parseCookies(req).av_session;
  deleteOtherSessionsForUser(user.id, currentToken);
  res.json({ ok: true });
});

app.post('/api/auth/logout', (req, res) => {
  const token = parseCookies(req).av_session;
  if (token) deleteSession(token);
  res.clearCookie('av_session', { path: '/' });
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  res.json(req.user || null);
});

// Public profile - anyone's rating history, no auth required to view it
// (only to post one). Username, not id, in the URL since that's what's
// human-shareable and what review rows link to.
app.get('/api/user/:username', (req, res) => {
  const user = getPublicUser(req.params.username);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  res.json(user);
});

app.get('/api/user/:username/reviews', (req, res) => {
  const user = getPublicUser(req.params.username);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  res.json({ results: getReviewsByUser(user.id, 20, offset), total: countReviewsByUser(user.id) });
});

// Fast, local-only, no MusicBrainz fallback - unlike /api/search this is
// meant to be called on every keystroke, so it can never afford the live
// lookup's multi-second retry path.
app.get('/api/suggest', (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json({ results: [], people: [] });
  res.json({ results: searchLocal(q, 8).map(publicAlbum), people: searchPeople(q, 3) });
});

app.get('/api/search', async (req, res) => {
  const q = (req.query.q || '').trim();
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  if (!q) return res.json({ results: [], total: 0, people: [] });

  const local = searchLocal(q, 24, offset);
  // People first on the first page: most searches on a credits site are names.
  const people = offset === 0 ? searchPeople(q, 8) : [];

  // Only the true first page ever merges in a live MusicBrainz search, and
  // only when local results are thin - MusicBrainz's own result set doesn't
  // compose with our local offset, so every later page (and any page once
  // local coverage is decent) is local-only with an exact DB-backed total,
  // which is what "load more" needs to know when to stop.
  // Also ask when nothing local looks like the album meant (only a tribute or a
  // demo version is saved, say), then rank both together.
  if (offset === 0 && (local.length < LOCAL_RESULT_FLOOR || !hasStrongMatch(q, local))) {
    try {
      let live = await searchReleaseGroups(q, 25);
      // Still nothing well known? Ask for every album with exactly this title; the one
      // with hundreds of releases is the one people mean.
      if (!hasStrongMatch(q, [...local, ...live]) && q.split(/\s+/).length <= 6) {
        try {
          live = [...live, ...(await searchAlbumsByTitle(q))];
        } catch (err) {
          console.error('title search failed', err.message);
        }
      }
      const liveById = new Map();
      for (const r of live) if (!liveById.has(r.id) || (r.releaseCount || 0) > (liveById.get(r.id).releaseCount || 0)) liveById.set(r.id, r);
      const seen = new Set(local.map((r) => r.id));
      const merged = local.map((r) => ({ ...r, releaseCount: liveById.get(r.id)?.releaseCount || r.releaseCount || null }));
      for (const r of liveById.values()) {
        if (!seen.has(r.id) && matchScore(q, r) >= 30) {
          seen.add(r.id);
          merged.push({ ...r, inDb: false });
        }
      }
      const ranked = rankAlbums(q, merged).slice(0, 40).map(publicAlbum);
      return res.json({ results: ranked, total: Math.max(ranked.length, countSearchLocal(q)), people });
    } catch (err) {
      console.error('live search failed', err.message);
      // MusicBrainz hiccup shouldn't break search entirely - fall back to what we have locally.
    }
  }

  res.json({ results: local.map(publicAlbum), total: countSearchLocal(q), people });
});

function withCreditSummary(album) {
  return album ? { ...album, creditSummary: summarizeCredits(album) } : album;
}

// Visitor actions for the 60-day test (searches, credit clicks, outbound links, shares).
// Sent with navigator.sendBeacon; small, rate-limited, never blocks the page.
const eventLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
app.post('/api/event', eventLimiter, express.text({ type: '*/*', limit: '2kb' }), (req, res) => {
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    logEvent({ type: body.type, path: body.path, detail: body.detail, userAgent: req.get('user-agent') });
  } catch {
    // ignore malformed beacons
  }
  res.status(204).end();
});

app.get('/api/album/:mbid', async (req, res) => {
  const { mbid } = req.params;
  if (!MBID_RE.test(mbid)) {
    return res.status(400).json({ error: 'Not a valid album id.' });
  }

  const cached = getAlbumLocal(mbid);
  if (cached) {
    if (fromHuman(req)) prioritizeAlbum(mbid);
    return res.json(withCreditSummary(cached));
  }

  // Not in our db yet - this is the "funnel": fetch it live from MusicBrainz,
  // save it permanently, and serve it. Next person to look this up gets it instantly.
  try {
    await importAlbum(mbid);
    res.json(withCreditSummary(getAlbumLocal(mbid)));
  } catch (err) {
    console.error('live album lookup failed', mbid, err.message);
    res.status(502).json({ error: 'Could not fetch this album from MusicBrainz right now. Try again shortly.' });
  }
});

app.get('/api/album/:mbid/similar', (req, res) => {
  const { mbid } = req.params;
  if (!MBID_RE.test(mbid)) {
    return res.status(400).json({ error: 'Not a valid album id.' });
  }
  const album = getAlbumLocal(mbid);
  if (!album) return res.status(404).json({ error: 'Album not in the database.' });
  res.json({ results: similarAlbums(mbid, album.genres, 12) });
});

app.get('/api/album/:mbid/reviews', (req, res) => {
  const { mbid } = req.params;
  if (!MBID_RE.test(mbid)) {
    return res.status(400).json({ error: 'Not a valid album id.' });
  }
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  const yourReview = req.user ? getUserReviewForAlbum(req.user.id, mbid) : null;
  res.json({ results: getReviewsForAlbum(mbid, 20, offset), total: countReviewsForAlbum(mbid), yourReview });
});

// Rate limited well below authLimiter's brute-force bound - this just keeps
// one visitor from spamming reviews, not guarding a secret.
const reviewLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many reviews submitted - try again later.' },
});

app.post('/api/album/:mbid/review', reviewLimiter, (req, res) => {
  const { mbid } = req.params;
  if (!MBID_RE.test(mbid)) {
    return res.status(400).json({ error: 'Not a valid album id.' });
  }
  if (!req.user) return res.status(401).json({ error: 'Sign in to rate this album.' });
  if (!albumExists(mbid)) return res.status(404).json({ error: 'Album not in the database.' });

  const rating = Number(req.body?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
    return res.status(400).json({ error: 'Rating must be a whole number from 1 to 10.' });
  }
  const body = String(req.body?.body || '').trim().slice(0, 4000);
  upsertReview(req.user.id, mbid, rating, body);
  res.json({ ok: true, rating: albumRatingSummary(mbid) });
});

app.delete('/api/album/:mbid/review', (req, res) => {
  const { mbid } = req.params;
  if (!MBID_RE.test(mbid)) {
    return res.status(400).json({ error: 'Not a valid album id.' });
  }
  if (!req.user) return res.status(401).json({ error: 'Sign in required.' });
  deleteReview(req.user.id, mbid);
  res.json({ ok: true, rating: albumRatingSummary(mbid) });
});

app.get('/api/stats', (req, res) => {
  res.json(stats());
});

// Public, non-secret site config the frontend needs at runtime - keeps
// affiliate tags an env var away instead of hardcoded/rebuilt into the JS
// (there's no build step to inject them at deploy time otherwise).
app.get('/api/config', (req, res) => {
  res.json({ amazonAssociateTag: process.env.AMAZON_ASSOCIATE_TAG || null });
});

app.get('/api/recent', (req, res) => {
  res.json({ results: recentlyAdded(14) });
});

app.get('/api/artists', (req, res) => {
  res.json({ results: listArtists(18, { random: true }) });
});

app.get('/api/featured', (req, res) => {
  res.json(featuredArtist() || {});
});

app.get('/api/trending', (req, res) => {
  res.json({ results: trendingSearches(10) });
});

const PAGE_SIZE = 60;
function pageParams(req) {
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  return { limit: PAGE_SIZE, offset };
}

app.get('/api/artists/all', (req, res) => {
  const { limit, offset } = pageParams(req);
  res.json({ results: listArtistsPage(limit, offset), total: countArtistsWithAlbums() });
});

app.get('/api/recent/all', (req, res) => {
  const { limit, offset } = pageParams(req);
  res.json({ results: recentlyAddedPage(limit, offset), total: stats().albums });
});

app.get('/api/trending-albums', (req, res) => {
  res.json({ results: trendingAlbums(20) });
});

app.get('/api/top-rated', (req, res) => {
  res.json({ results: topRatedAlbums(20) });
});

app.get('/api/recent-reviews', (req, res) => {
  res.json({ results: recentReviews(12) });
});

app.get('/api/on-this-day', (req, res) => {
  res.json({ results: onThisDayAlbums(8), label: todayLabel() });
});

app.get('/api/on-this-day/all', (req, res) => {
  const { limit, offset } = pageParams(req);
  res.json({ results: onThisDayAlbums(limit, offset), total: countOnThisDayAlbums(), label: todayLabel() });
});

app.get('/api/in-memoriam', (req, res) => {
  res.json({ results: inMemoriam(8) });
});

app.get('/api/in-memoriam/all', (req, res) => {
  const { limit, offset } = pageParams(req);
  res.json({ results: inMemoriam(limit, offset), total: countInMemoriam() });
});

// --- Watchlist ("My Albums") - a signed-in visitor's private saved list of
// albums and artists. Private by design (unlike reviews, never shown on a
// public profile) - it's a personal "check this out later" list, not a
// public statement the way a rating is. ---

const WATCHLIST_ITEM_TYPES = new Set(['album', 'artist']);
function validWatchlistItem(itemType, itemId) {
  return WATCHLIST_ITEM_TYPES.has(itemType) && MBID_RE.test(itemId || '');
}

app.post('/api/watchlist', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Sign in required.' });
  const { itemType, itemId } = req.body || {};
  if (!validWatchlistItem(itemType, itemId)) return res.status(400).json({ error: 'Invalid item.' });
  const exists = itemType === 'album' ? albumExists(itemId) : !!getArtistLocal(itemId);
  if (!exists) return res.status(404).json({ error: 'Not found.' });
  addToWatchlist(req.user.id, itemType, itemId);
  res.json({ ok: true });
});

app.delete('/api/watchlist', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Sign in required.' });
  const { itemType, itemId } = req.body || {};
  if (!validWatchlistItem(itemType, itemId)) return res.status(400).json({ error: 'Invalid item.' });
  removeFromWatchlist(req.user.id, itemType, itemId);
  res.json({ ok: true });
});

app.get('/api/watchlist/status', (req, res) => {
  const { itemType, itemId } = req.query;
  if (!req.user || !validWatchlistItem(itemType, itemId)) return res.json({ saved: false });
  res.json({ saved: isInWatchlist(req.user.id, itemType, String(itemId)) });
});

app.get('/api/watchlist/albums', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Sign in required.' });
  const { limit, offset } = pageParams(req);
  res.json({ results: getWatchlistAlbums(req.user.id, limit, offset), total: countWatchlistAlbums(req.user.id) });
});

app.get('/api/watchlist/artists', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Sign in required.' });
  const { limit, offset } = pageParams(req);
  res.json({ results: getWatchlistArtists(req.user.id, limit, offset), total: countWatchlistArtists(req.user.id) });
});

app.get('/api/decades', (req, res) => {
  res.json({ results: decadeCounts() });
});

const DECADE_RE = /^\d{4}$/;
app.get('/api/decade/:decade', (req, res) => {
  const decade = Number(req.params.decade);
  if (!DECADE_RE.test(req.params.decade) || decade % 10 !== 0) {
    return res.status(400).json({ error: 'Not a valid decade.' });
  }
  const { limit, offset } = pageParams(req);
  res.json({ results: albumsByDecade(decade, limit, offset), total: countAlbumsByDecade(decade) });
});

app.get('/api/genres', (req, res) => {
  res.json({ results: genreCounts() });
});

// Query-string genre ("?name=") rather than a path segment - genre names can
// contain spaces, "&", "/" (e.g. "Drum & Bass", "Folk/Americana") which would
// otherwise collide with route/path parsing.
app.get('/api/genre', (req, res) => {
  const genre = (req.query.name || '').trim();
  if (!genre) return res.status(400).json({ error: 'Not a valid genre.' });
  res.json({ results: albumsByGenre(genre) });
});

app.get('/api/artist/:mbid', async (req, res) => {
  const { mbid } = req.params;
  if (!MBID_RE.test(mbid)) {
    return res.status(400).json({ error: 'Not a valid artist id.' });
  }
  let artist = getArtistLocal(mbid);
  if (!artist) return res.status(404).json({ error: 'Artist not in the database.' });

  // bio === null means we've never looked it up on Wikipedia yet. '' means we
  // tried and found nothing, so don't keep re-hitting Wikipedia on every view.
  // A cached bio that doesn't look musical (e.g. an early lookup for "Heart"
  // landing on the anatomy article) gets treated as never-looked-up so it
  // self-heals on next view instead of staying wrong forever.
  const needsLookup = artist.bio === null || (artist.bio && !looksMusical(artist.bio));
  if (needsLookup) {
    try {
      const found = await getArtistBio(artist.name, artist.disambiguation);
      setArtistBio(mbid, found || { bio: '', imageUrl: null, wikiUrl: null });
      artist = getArtistLocal(mbid);
    } catch (err) {
      console.error('wikipedia bio lookup failed', artist.name, err.message);
    }
  }
  withPersonCredits(artist, req);
  res.json({ ...artist, roleLine: personSummary(artist).roleLine });
});

app.get('/api/artist/:mbid/similar', (req, res) => {
  const { mbid } = req.params;
  if (!MBID_RE.test(mbid)) {
    return res.status(400).json({ error: 'Not a valid artist id.' });
  }
  if (!getArtistLocal(mbid)) return res.status(404).json({ error: 'Artist not in the database.' });
  res.json({ results: similarArtists(mbid, 12) });
});

// Separate from the main artist fetch (like /similar above) so a slow or
// missing SeatGeek lookup never holds up the rest of the page. Deceased
// artists (see the In Memoriam feature) never get a real lookup - showing
// "upcoming shows" for someone who's died would be worse than showing
// nothing, not just pointless.
app.get('/api/artist/:mbid/shows', async (req, res) => {
  const { mbid } = req.params;
  if (!MBID_RE.test(mbid)) {
    return res.status(400).json({ error: 'Not a valid artist id.' });
  }
  const artist = getArtistLocal(mbid);
  if (!artist) return res.status(404).json({ error: 'Artist not in the database.' });
  if (artist.diedDate) return res.json({ results: [] });
  res.json({ results: await getUpcomingShows(artist.name) });
});

// Powers the poster picker - a visitor searches an artist name, optionally
// narrows by date once they see the results, and picks the specific past
// show they were actually at. Not artist-mbid-scoped like the routes above
// since setlist.fm is keyed by its own artist matching, not MusicBrainz ids.
app.get('/api/setlists/search', async (req, res) => {
  const artistName = String(req.query.artist || '').trim();
  if (!artistName) return res.json({ results: [] });
  const date = String(req.query.date || '').trim() || undefined;
  res.json({ results: await searchSetlists(artistName, { date }) });
});

// --- Real, shareable URLs for albums/artists (SPA routes, server-rendered
// meta tags). Without this every page on the site was the same URL, which
// meant nothing could be bookmarked/shared and Google could never index an
// individual album or artist page - only ever the homepage. ---

function escapeAttr(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function ordinal(n) {
  const suffixes = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (suffixes[(v - 20) % 10] || suffixes[v] || suffixes[0]);
}
// UTC explicitly, not server-local time - SQLite's own `datetime('now')`
// (what the on-this-day queries match against) is always UTC, so the label
// has to use the same clock or it could name a different day than the data
// actually matches near a local-midnight boundary.
function todayLabel() {
  const now = new Date();
  return `${MONTH_NAMES[now.getUTCMonth()]} ${ordinal(now.getUTCDate())}`;
}

// ISO 8601 duration (e.g. "PT4M56S") - the format schema.org's MusicRecording
// duration property expects.
function isoDuration(ms) {
  if (!ms) return undefined;
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `PT${m}M${s}S`;
}

// Structured data so search engines can show rich results (cover art, track
// listings, artist info) instead of a plain blue link - meaningfully better
// SEO than the og:/twitter: meta tags alone, which only control how a link
// looks when *shared*, not how it's indexed.
function albumJsonLd(req, album) {
  const url = `${req.protocol}://${req.get('host')}/album/${album.id}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'MusicAlbum',
    name: album.title,
    url,
    byArtist: (album.artists || []).map((a) => ({ '@type': 'MusicGroup', name: a.name })),
    datePublished: album.date || undefined,
    image: album.coverArtUrl || undefined,
    genre: (album.genres || []).length ? album.genres : undefined,
    numTracks: (album.tracks || []).length || undefined,
    aggregateRating: album.rating && album.rating.count ? {
      '@type': 'AggregateRating',
      ratingValue: album.rating.average,
      ratingCount: album.rating.count,
      bestRating: 10,
      worstRating: 1,
    } : undefined,
    track: (album.tracks || []).map((t) => ({
      '@type': 'MusicRecording',
      name: t.title,
      duration: isoDuration(t.length),
    })),
  };
}

function artistJsonLd(req, artist) {
  const url = `${req.protocol}://${req.get('host')}/artist/${artist.id}`;
  const isPerson = artist.type === 'Person';
  return {
    '@context': 'https://schema.org',
    '@type': isPerson ? 'Person' : 'MusicGroup',
    name: artist.name,
    url,
    description: artist.bio || undefined,
    image: artist.coverArtUrl || undefined,
    sameAs: artist.wikiUrl ? [artist.wikiUrl] : undefined,
    birthDate: isPerson ? artist.bornDate || undefined : undefined,
    deathDate: isPerson ? artist.diedDate || undefined : undefined,
  };
}

// WebSite + SearchAction - lets Google show a search box directly in its own
// results page for a branded query like "Albumverse" (a word-of-mouth/social
// share is exactly the kind of thing that generates that query), rather than
// sending someone to the homepage with no obvious next step. Album/artist
// pages already get their own JSON-LD; the homepage had none at all.
function websiteJsonLd(req) {
  const base = `${req.protocol}://${req.get('host')}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'Albumverse',
    url: `${base}/`,
    potentialAction: {
      '@type': 'SearchAction',
      target: `${base}/search?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  };
}

// BreadcrumbList - a visible breadcrumb trail (Albumverse > Artist > Album)
// in Google's own search result instead of a plain URL, a real click-through
// improvement independent of ranking. `items` is everything after the
// implicit Home root, as [{ name, path }] (path relative, e.g. "/artist/x").
function breadcrumbJsonLd(req, items) {
  const base = `${req.protocol}://${req.get('host')}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Albumverse', item: `${base}/` },
      ...items.map((it, i) => ({
        '@type': 'ListItem',
        position: i + 2,
        name: it.name,
        item: `${base}${it.path}`,
      })),
    ],
  };
}

function renderIndexWithMeta(req, { title, description, image, jsonLd, ogType = 'website', fullTitle, bodyHtml }) {
  let html = fs.readFileSync(indexHtmlPath, 'utf8');
  const safeTitle = escapeAttr(title || 'Albumverse');
  const safeDesc = escapeAttr(description || 'A music database - search albums, see who wrote and performed every track.');
  // canonical/og:url without tracking tags, so ?ref=yt links don't look like separate pages to Google
  const clean = new URL(req.originalUrl, 'http://x');
  clean.searchParams.delete('ref');
  const url = `${req.protocol}://${req.get('host')}${clean.pathname}${clean.search}`;
  const tags = [
    `<link rel="canonical" href="${escapeAttr(url)}" />`,
    `<meta property="og:title" content="${safeTitle}" />`,
    `<meta property="og:description" content="${safeDesc}" />`,
    `<meta property="og:type" content="${ogType}" />`,
    `<meta property="og:url" content="${escapeAttr(url)}" />`,
    image ? `<meta property="og:image" content="${escapeAttr(image)}" />` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="description" content="${safeDesc}" />`,
    // Escape "<" so a title/bio containing a literal "</script>" (album
    // titles are free text, bios are scraped from Wikipedia) can't break out
    // of the script tag early - JSON.stringify alone doesn't escape "/".
    // jsonLd can be one object or an array (e.g. MusicAlbum + BreadcrumbList
    // together) - Google supports multiple separate JSON-LD <script> tags on
    // one page, so each just gets its own rather than needing an @graph.
    ...[].concat(jsonLd || []).map(
      (ld) => `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`
    ),
  ].join('\n    ');
  // Avoid "Albumverse — Albumverse" for the homepage, the one caller with no
  // real page-specific title of its own.
  // fullTitle: a page that already names itself fully (album credit pages) skips the
  // " — Albumverse" suffix so the words people search for fit in Google's ~60 characters.
  const titleTag = fullTitle ? escapeAttr(fullTitle) : title ? `${safeTitle} — Albumverse` : 'Albumverse';
  html = html.replace('<title>Albumverse</title>', `<title>${titleTag}</title>\n    ${tags}`);
  // Server-rendered content so crawlers get the real text in the first response; app.js
  // removes this block on load and renders the same data itself.
  if (bodyHtml) {
    html = html.replace('<main id="app">', `<main id="app">\n    <div id="ssr-content">${bodyHtml}</div>`);
    // the homepage's headline lives in the shared template: on other pages it isn't their main heading
    html = html.replace('<h1>Who played on that record?</h1>', '<p class="home-title">Who played on that record?</p>');
  }
  return html;
}

app.get('/album/:mbid', (req, res) => {
  logView(req, null);
  const album = MBID_RE.test(req.params.mbid) ? getAlbumLocal(req.params.mbid) : null;
  if (!album) return res.sendFile(indexHtmlPath);
  const creditGroups = summarizeCredits(album);
  const description = creditsDescription(album, creditGroups);
  const primaryArtist = (album.artists || [])[0];
  const breadcrumbItems = primaryArtist
    ? [{ name: primaryArtist.name, path: `/artist/${primaryArtist.id}` }, { name: album.title, path: `/album/${album.id}` }]
    : [{ name: album.title, path: `/album/${album.id}` }];
  res.send(renderIndexWithMeta(req, {
    title: album.title,
    description,
    image: album.coverArtUrl,
    jsonLd: [albumJsonLd(req, album), breadcrumbJsonLd(req, breadcrumbItems)],
    ogType: 'music.album',
    fullTitle: creditsTitle(album),
    bodyHtml: creditsHtml(album, creditGroups),
  }));
});

// Share image and website badge for a musician's credits (cards.js).
app.get('/card/artist/:mbid.png', async (req, res) => {
  const artist = MBID_RE.test(req.params.mbid) ? getArtistLocal(req.params.mbid) : null;
  if (!artist || artist.type === 'Group') return res.status(404).send('not found');
  withPersonCredits(artist, req);
  try {
    const file = await personCard(artist.id, { name: artist.name, summary: personSummary(artist), imageUrl: artistImages([artist.id], 1)[0] || null });
    res.set('Cache-Control', 'public, max-age=86400').type('png').sendFile(file);
  } catch (err) {
    console.error('card failed', artist.id, err.message);
    res.status(500).send('could not draw the card');
  }
});
app.get('/badge/artist/:mbid.svg', (req, res) => {
  const artist = MBID_RE.test(req.params.mbid) ? getArtistLocal(req.params.mbid) : null;
  if (!artist) return res.status(404).send('not found');
  withPersonCredits(artist, req);
  res.set('Cache-Control', 'public, max-age=86400').type('image/svg+xml').send(badgeSvg(personSummary(artist).nCredits));
});

// One song's credits (a track with 2+ credited people); everything else goes to the album.
app.get('/album/:mbid/track/:pos', (req, res) => {
  logView(req, null);
  const album = MBID_RE.test(req.params.mbid) ? getAlbumLocal(req.params.mbid) : null;
  if (!album) return res.sendFile(indexHtmlPath);
  const track = (album.tracks || []).find((t) => String(t.position) === String(req.params.pos));
  if (!track || !songHasPage(track)) return res.redirect(301, `/album/${album.id}`);
  const base = `${req.protocol}://${req.get('host')}`;
  const primaryArtist = (album.artists || [])[0];
  const crumbs = [
    ...(primaryArtist ? [{ name: primaryArtist.name, path: `/artist/${primaryArtist.id}` }] : []),
    { name: album.title, path: `/album/${album.id}` },
    { name: track.title, path: `/album/${album.id}/track/${track.position}` },
  ];
  const person = (p) => ({ '@type': 'Person', name: p.name, ...(p.mbid ? { url: `${base}/artist/${p.mbid}` } : {}) });
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'MusicRecording',
    name: track.title,
    url: `${base}/album/${album.id}/track/${track.position}`,
    byArtist: (album.artists || []).map((a) => ({ '@type': 'MusicGroup', name: a.name })),
    inAlbum: { '@type': 'MusicAlbum', name: album.title, url: `${base}/album/${album.id}` },
    duration: isoDuration(track.length),
    recordingOf: (track.writers || []).length ? { '@type': 'MusicComposition', name: track.title, composer: track.writers.map(person) } : undefined,
    contributor: (track.performers || []).slice(0, 30).map(person),
  };
  res.send(renderIndexWithMeta(req, {
    title: track.title,
    description: songDescription(album, track),
    image: album.coverArtUrl,
    jsonLd: [ld, breadcrumbJsonLd(req, crumbs)],
    ogType: 'music.song',
    fullTitle: songTitle(album, track),
    bodyHtml: songHtml(album, track),
  }));
});

// Full-career credit groups (personCredits.js): from MusicBrainz relationships once fetched,
// else from albums already on the site. Opening a not-yet-filled person moves them to the
// front of the background queue.
// Bots don't get to reorder the background queues.
function fromHuman(req) {
  return !isBotTraffic(req.get('user-agent') || null, req.get('referer') || null, req.query?.q || null, req.ip || null);
}

function withPersonCredits(artist, req) {
  const fetched = creditsFetchedAt(artist.id);
  if (!fetched && artist.type !== 'Group' && fromHuman(req)) prioritizePerson(artist.id);
  artist.creditGroups = personCreditGroups(artist, getPersonCredits(artist.id));
  artist.creditsComplete = !!fetched;
  if (artist.type !== 'Group') {
    const s = personSummary(artist);
    artist.knownFor = knownFor(s, 4);
    const acts = s.actCounts.slice(0, 8);
    const ids = artistIdsByExactNames(acts.map((a) => a.name));
    artist.workedWith = acts.map((a) => ({ ...a, id: ids[a.name] || null }));
    const albumIds = artist.creditGroups.flatMap((g) => g.items.map((i) => i.id));
    artist.collaborators = collaboratorsFor(artist.id, albumIds, 10);
    // Song by song, from album tracklists. Credits saved by name only (Discogs)
    // count when no one else in the database has this exact name.
    artist.songs = songsForPerson(artist.id, artist.name, { withName: findArtistByExactName(artist.name).length === 1 });
  }
  return artist;
}

// Credited names that came from Discogs (no MusicBrainz id): send them to their person page
// if we know them, otherwise look them up once on MusicBrainz, otherwise search.
const NAME_RE = /^[^<>/\\]{1,120}$/;
app.get('/name/:name', async (req, res) => {
  const name = String(req.params.name || '').trim();
  if (!NAME_RE.test(name)) return res.redirect('/');
  const local = findArtistByExactName(name);
  if (local.length === 1) return res.redirect(301, `/artist/${local[0].id}`);
  try {
    const found = await searchArtist(name);
    if (found && found.name.toLowerCase() === name.toLowerCase()) {
      upsertArtist({ mbid: found.mbid, name: found.name, disambiguation: found.disambiguation });
      if (fromHuman(req)) prioritizePerson(found.mbid);
      return res.redirect(302, `/artist/${found.mbid}`);
    }
  } catch (err) {
    console.error('name lookup failed', name, err.message);
  }
  res.redirect(302, `/search?q=${encodeURIComponent(name)}`);
});

// The same bar as the sitemap (sitemapWorker.js): on fewer than 3 albums and no bio.
const THIN_PERSON_ALBUMS = 3;
function thinPerson(artist, summary) {
  return !artist.bio && Math.max(summary.nAlbums || 0, summary.nCredits || 0) < THIN_PERSON_ALBUMS;
}

app.get('/artist/:mbid', (req, res) => {
  logView(req, null);
  const artist = MBID_RE.test(req.params.mbid) ? getArtistLocal(req.params.mbid) : null;
  if (!artist) return res.sendFile(indexHtmlPath);
  withPersonCredits(artist, req);
  // Most of the site's search impressions are people's names landing here, so the title,
  // description and server-rendered HTML lead with what this person did (credits.js).
  const summary = personSummary(artist);
  // A person with one or two credits is a thin page; hundreds of thousands of them made
  // Google judge the site low value (Search Console, Dec 29 2026: 321,841 pages
  // "Discovered - currently not indexed"). Still visible and linked, just not indexed.
  if (thinPerson(artist, summary)) res.set('X-Robots-Tag', 'noindex, follow');
  res.send(renderIndexWithMeta(req, {
    title: artist.name,
    description: personDescription(artist, summary),
    image: artist.coverArtUrl,
    jsonLd: [artistJsonLd(req, artist), breadcrumbJsonLd(req, [{ name: artist.name, path: `/artist/${artist.id}` }])],
    ogType: 'profile',
    fullTitle: personTitle(artist, summary),
    bodyHtml: personHtml(artist, summary, artist),
  }));
});

app.get('/user/:username', (req, res) => {
  logView(req, null);
  const user = USERNAME_RE.test(req.params.username) ? getPublicUser(req.params.username) : null;
  if (!user) return res.sendFile(indexHtmlPath);
  res.send(renderIndexWithMeta(req, {
    title: `${user.username}'s reviews`,
    description: `${user.username}'s ratings and reviews on Albumverse.`,
  }));
});

// Real server-side redirect, not a client-side SPA route - works with no
// JS, and a 302 to the actual canonical album URL means Google never has a
// non-deterministic "/random" page to try to index.
// Privacy policy: needed for the YouTube API app's Google sign-in (publishing status
// "In production") and for Amazon Associates' disclosure requirement.
app.get('/privacy', (req, res) => {
  logView(req, null);
  const contact = process.env.CONTACT_EMAIL ? `<a href="mailto:${escapeAttr(process.env.CONTACT_EMAIL)}">${escapeAttr(process.env.CONTACT_EMAIL)}</a>` : 'the contact details on our social accounts';
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Privacy Policy — Albumverse</title><link rel="stylesheet" href="/style.css" /></head>
  <body><main style="max-width:760px;margin:40px auto;padding:0 20px;line-height:1.6">
  <p><a href="/">&larr; Albumverse</a></p>
  <h1>Privacy Policy</h1>
  <p><em>Last updated: November 17, 2026</em></p>
  <p>Albumverse (albumverse.com) is a music credits database. This page explains what we collect and why.</p>
  <h2>What we collect</h2>
  <ul>
    <li><strong>Usage data.</strong> When you visit a page we log the page address, the referring page, your browser's user-agent string, and the time. We also log simple actions such as searches and clicks on credits or outbound links. We use this only to understand which pages are useful. We do not sell it or use it for advertising profiles.</li>
    <li><strong>Accounts (optional).</strong> If you create an account we store your username, a hashed (not readable) password, a hashed recovery code, and the ratings, reviews and saved albums you add.</li>
    <li><strong>Cookies.</strong> We use one session cookie to keep you signed in. We don't use advertising or tracking cookies.</li>
  </ul>
  <h2>Links to other sites</h2>
  <p>Albumverse links to Spotify, Apple Music, YouTube Music, Amazon, SeatGeek and others. Albumverse is a participant in the Amazon Services LLC Associates Program, an affiliate advertising program; as an Amazon Associate we earn from qualifying purchases. Sites you visit through our links have their own privacy policies.</p>
  <h2>YouTube</h2>
  <p>Our YouTube channel publishes short videos using YouTube API Services. Videos on YouTube are covered by the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a> and the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>. The site does not access your YouTube or Google account.</p>
  <h2>Music data</h2>
  <p>Album, artist and credit information comes from MusicBrainz, Discogs and Wikipedia.</p>
  <h2>Your choices</h2>
  <p>You can use Albumverse without an account. To delete your account and its reviews, contact us at ${contact}.</p>
  </main></body></html>`);
});

app.get('/random', (req, res) => {
  const id = randomAlbumId();
  res.redirect(id ? `/album/${id}` : '/');
});

app.get('/trending', (req, res) => {
  logView(req, null);
  const [top] = trendingAlbums(1);
  res.send(renderIndexWithMeta(req, {
    title: 'Trending this week',
    description: 'The most-viewed albums on Albumverse this week.',
    image: top && top.coverArtUrl,
  }));
});

app.get('/top-rated', (req, res) => {
  logView(req, null);
  const [top] = topRatedAlbums(1);
  res.send(renderIndexWithMeta(req, {
    title: 'Top rated albums',
    description: 'The highest user-rated albums on Albumverse.',
    image: top && top.coverArtUrl,
  }));
});

app.get('/on-this-day', (req, res) => {
  logView(req, null);
  const label = todayLabel();
  const albums = onThisDayAlbums(10);
  const top = albums[albums.length - 1];
  res.send(renderIndexWithMeta(req, {
    title: `On this day: ${label}`,
    description: `Albums first released on ${label} across music history, on Albumverse.`,
    image: top && top.coverArtUrl,
  }));
});

app.get('/in-memoriam', (req, res) => {
  logView(req, null);
  // The most recent loss's own photo as the share image - same "give every
  // browse page a real og:image" pass as trending/top-rated/on-this-day/
  // recent/decade/genre/artists/search above, called out with its own
  // comment since this is arguably the page most likely to be shared out of
  // genuine sentiment rather than casual browsing.
  const [mostRecent] = inMemoriam(1);
  res.send(renderIndexWithMeta(req, {
    title: 'In Memoriam',
    description: "Musicians in Albumverse's database whose MusicBrainz profile records that they've passed away, most recent first.",
    image: mostRecent && mostRecent.imageUrl,
  }));
});

app.get('/poster', (req, res) => {
  logView(req, null);
  res.send(renderIndexWithMeta(req, {
    title: 'Concert Poster Maker',
    description: 'Turn a real show you were at into a shareable poster - artist, date, venue, and the actual setlist.',
  }));
});

app.get('/my-albums', (req, res) => {
  logView(req, null);
  res.send(renderIndexWithMeta(req, {
    title: 'My Albums',
    description: 'Your saved albums and artists on Albumverse.',
  }));
});

app.get('/artists', (req, res) => {
  logView(req, null);
  // listArtists() (used by the homepage's own "Browse artists" rail) requires
  // >= 2 albums and is a curated/random sample - not what this page actually
  // shows. listArtistsPage() is the real data source (see /api/artists/all).
  const [top] = listArtistsPage(1, 0);
  res.send(renderIndexWithMeta(req, {
    title: 'Artists',
    description: 'Browse every artist in the Albumverse database.',
    image: top && top.coverArtUrl,
  }));
});

app.get('/api/home', (req, res) => {
  try {
    res.json(buildHome());
  } catch (err) {
    console.error('home build failed', err.message);
    res.status(500).json({ error: 'home unavailable' });
  }
});

// People pages: everyone with filled-in credits, or one role, ranked by albums credited.
const ROLE_PAGES = {
  producer: { title: 'Music producers', blurb: 'Record producers ranked by albums produced, with every credit.' },
  songwriter: { title: 'Songwriters', blurb: 'Songwriters ranked by albums their songs appear on.' },
  performer: { title: 'Session musicians', blurb: 'The musicians who played on the records: guitar, drums, keys, vocals and more.' },
  engineering: { title: 'Engineers & mixers', blurb: 'Recording, mixing and mastering engineers and their albums.' },
  arrangement: { title: 'Arrangers', blurb: 'Arrangers and conductors and the albums they shaped.' },
};
const roleParam = (r) => (PEOPLE_ROLES.includes(r) ? r : null);

app.get('/api/people', (req, res) => {
  const role = roleParam(req.query.role);
  const { limit, offset } = pageParams(req);
  res.json({ results: browsePeople(role, limit, offset), total: countPeople(role), role });
});

app.get('/people', (req, res) => {
  logView(req, null);
  const role = roleParam(req.query.role);
  const page = role ? ROLE_PAGES[role] : { title: 'People', blurb: 'The producers, songwriters and musicians behind the records, ranked by albums credited.' };
  const top = browsePeople(role, 60, 0);
  const esc = (x) => escapeAttr(String(x));
  const body = `<article class="ssr-people"><h1>${esc(page.title)}</h1><p>${esc(page.blurb)}</p><ol>${top
    .map((p) => `<li><a href="/artist/${esc(p.id)}">${esc(p.name)}</a> (${p.credits} albums)</li>`).join('')}</ol></article>`;
  res.send(renderIndexWithMeta(req, {
    title: page.title,
    description: `${page.blurb}${top.length ? ` Including ${top.slice(0, 3).map((p) => p.name).join(', ')}.` : ''}`.slice(0, 158),
    bodyHtml: body,
  }));
});

app.get('/recent', (req, res) => {
  logView(req, null);
  const [top] = recentlyAdded(1);
  res.send(renderIndexWithMeta(req, {
    title: 'Recently added',
    description: 'The latest albums added to Albumverse.',
    image: top && top.coverArtUrl,
  }));
});

app.get('/decade/:decade', (req, res) => {
  logView(req, null);
  const decade = req.params.decade;
  if (!DECADE_RE.test(decade) || Number(decade) % 10 !== 0) return res.sendFile(indexHtmlPath);
  const [top] = albumsByDecade(Number(decade), 1);
  res.send(renderIndexWithMeta(req, {
    title: `${decade}s`,
    description: `Albums released in the ${decade}s on Albumverse.`,
    image: top && top.coverArtUrl,
  }));
});

app.get('/genre', (req, res) => {
  const genre = (req.query.name || '').trim();
  logView(req, genre || null);
  if (!genre) return res.sendFile(indexHtmlPath);
  const [top] = albumsByGenre(genre, 1);
  res.send(renderIndexWithMeta(req, {
    title: genre,
    description: `${genre} albums on Albumverse.`,
    image: top && top.coverArtUrl,
  }));
});

app.get('/search', (req, res) => {
  const q = (req.query.q || '').trim();
  logView(req, q || null);
  // Search-result pages shouldn't be in Google: they were the top landing page
  // from search (Dec 2026) and Google treats them as thin content. "follow"
  // keeps Google following their links to the album and artist pages.
  if (q) res.set('X-Robots-Tag', 'noindex, follow');
  if (!q) return res.sendFile(indexHtmlPath);
  const [top] = searchLocal(q, 1);
  res.send(renderIndexWithMeta(req, {
    title: `Search: ${q}`,
    description: `Search results for "${q}" on Albumverse.`,
    image: top && top.coverArtUrl,
  }));
});

// Sitemap index + chunks: Google reads at most 50,000 URLs per sitemap file, and the
// catalog (artists + albums) can pass that. /sitemap.xml lists the chunk files.
const SITEMAP_CHUNK = 40000;
// The bot re-check: rows are found on a background thread (botWorker.js,
// read-only) and marked here 500 at a time, letting page requests in between.
let botWorker = null;
let botRecheckRunning = false;
// The old-Android-Chrome rule (Dec 15 2026) also runs once over the last 30
// days, so the 60-day test numbers lose the scraper traffic already counted.
// v2 (Dec 18 2026): also ancient browser IDs, sitemap/spam referrers, heavy IDs.
// v3 (Dec 22 2026): also visitors reloading the same few pages all day.
// v4 (Dec 26 2026): also visitors running 20+ /search pages in a day.
const OLD_BROWSER_BACKFILL_KEY = 'bot_old_browser_backfill_v4';
let botBackfillPending = false;
function runBotRecheck() {
  if (botRecheckRunning) return;
  botRecheckRunning = true;
  botBackfillPending = getAppState(OLD_BROWSER_BACKFILL_KEY) !== 'done';
  if (!botWorker) {
    botWorker = new Worker(new URL('./botWorker.js', import.meta.url));
    botWorker.unref();
    botWorker.on('message', (m) => {
      if (m.error) { botRecheckRunning = false; return console.error(`bot re-check failed after ${Math.round(m.ms / 1000)}s: ${m.error}`); }
      if (m.ms > 5000) console.log(`bot re-check: rows found in ${Math.round(m.ms / 1000)}s (background thread)`);
      const ids = m.ids;
      let n = 0;
      const step = (i) => {
        try { n += timed('bot marking', () => markBotBatch(ids.slice(i, i + 500))); } catch (err) { console.error('bot marking failed', err.message); }
        if (i + 500 < ids.length) return setImmediate(step, i + 500);
        try { markTemplateSearchEvents(botRecheckSince()); } catch {}
        if (n) console.log(`bot filter: reclassified ${n} page views as bot traffic${m.backfill ? ' (30-day old-browser pass)' : ''}`);
        if (m.backfill) setAppState(OLD_BROWSER_BACKFILL_KEY, 'done');
        botRecheckRunning = false;
      };
      step(0);
    });
    botWorker.on('error', (err) => { console.error('bot re-check thread crashed:', err.message); botWorker = null; botRecheckRunning = false; });
    botWorker.on('exit', () => { botWorker = null; botRecheckRunning = false; });
  }
  if (botBackfillPending) {
    const since = new Date(Date.now() - 30 * 864e5).toISOString().replace('T', ' ').slice(0, 19);
    botWorker.postMessage({ since, only: 'oldbrowser', backfill: true });
  } else botWorker.postMessage({ since: botRecheckSince() });
}

// Built at most every 6 hours, on a separate thread (sitemapWorker.js): the
// song list joins the whole credits table and once took ~16 minutes, which
// froze the site (Dec 10 2026). Requests get the last finished list; before
// the first one is ready, the sitemap answers 503 so Google simply retries.
let sitemapCache = { at: 0, base: '', list: [] };
let sitemapWorker = null;
let sitemapBuilding = false;
function requestSitemapBuild(base) {
  if (sitemapBuilding) return;
  sitemapBuilding = true;
  if (!sitemapWorker) {
    sitemapWorker = new Worker(new URL('./sitemapWorker.js', import.meta.url));
    sitemapWorker.unref();
    sitemapWorker.on('message', (m) => {
      sitemapBuilding = false;
      if (m.error) return console.error(`sitemap build failed after ${Math.round(m.ms / 1000)}s: ${m.error}`);
      sitemapCache = { at: Date.now(), base: m.base, list: m.list };
      console.log(`sitemap: ${m.list.length} URLs built in ${Math.round(m.ms / 1000)}s (background thread)`);
    });
    sitemapWorker.on('error', (err) => { console.error('sitemap worker crashed:', err.message); sitemapWorker = null; sitemapBuilding = false; });
    sitemapWorker.on('exit', () => { sitemapWorker = null; sitemapBuilding = false; });
  }
  sitemapWorker.postMessage({ base });
}
function sitemapUrlEntries(base) {
  const fresh = sitemapCache.list.length && sitemapCache.base === base && Date.now() - sitemapCache.at < 6 * 3600 * 1000;
  if (!fresh) requestSitemapBuild(base);
  return sitemapCache.base === base ? sitemapCache.list : [];
}
const xmlEsc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');

app.get('/sitemap.xml', (req, res) => {
  const base = `${req.protocol}://${req.get('host')}`;
  const ready = sitemapUrlEntries(base);
  if (!ready.length) return res.set('Retry-After', '300').status(503).type('text/plain').send('Sitemap is being built, try again in a few minutes.');
  const n = Math.max(1, Math.ceil(ready.length / SITEMAP_CHUNK));
  const items = Array.from({ length: n }, (_, i) => `<sitemap><loc>${base}/sitemaps/${i + 1}.xml</loc></sitemap>`);
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ${items.join('\n  ')}\n</sitemapindex>`);
});

app.get('/sitemaps/:n.xml', (req, res) => {
  const base = `${req.protocol}://${req.get('host')}`;
  const i = parseInt(req.params.n, 10) - 1;
  const all = sitemapUrlEntries(base);
  if (!all.length) return res.set('Retry-After', '300').status(503).type('text/plain').send('Sitemap is being built, try again in a few minutes.');
  const chunk = all.slice(i * SITEMAP_CHUNK, (i + 1) * SITEMAP_CHUNK);
  if (!Number.isInteger(i) || i < 0 || !chunk.length) return res.status(404).type('text/plain').send('not found');
  const urls = chunk.map((u) => `<url><loc>${xmlEsc(u.loc)}</loc>${u.lastmod ? `<lastmod>${xmlEsc(u.lastmod)}</lastmod>` : ''}</url>`);
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ${urls.join('\n  ')}\n</urlset>`);
});

// Fixed-length digest comparison so a wrong guess can't be timed byte-by-byte
// - crypto.timingSafeEqual itself requires equal-length buffers, which a raw
// header string comparison wouldn't guarantee.
function safeEqual(a, b) {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

// Gated by ANALYTICS_PASSWORD so this is opt-in rather than breaking local
// dev (where it's typically unset) - but it MUST be set in production, since
// this page has no other protection and shows real traffic/search data.
function requireAnalyticsAuth(req, res, next) {
  const password = process.env.ANALYTICS_PASSWORD;
  if (!password) return next();

  const expected = 'Basic ' + Buffer.from(`admin:${password}`).toString('base64');
  const auth = req.headers.authorization;
  if (auth && safeEqual(auth, expected)) return next();

  res.set('WWW-Authenticate', 'Basic realm="Albumverse Analytics"');
  res.status(401).send('Authentication required.');
}

// Internal-only traffic dashboard. Not linked from the site nav, not part of
// the SPA - a plain server-rendered page since this is a tool for us, not visitors.
// Musicians to tell about their credits page (for sharing their card/badge).
app.get('/admin/outreach', requireAnalyticsAuth, (req, res) => {
  const rows = outreachCandidates(80);
  const shares = db_shareCounts();
  res.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Outreach — Albumverse</title><link rel="stylesheet" href="/style.css"></head><body style="padding:20px;max-width:900px;margin:auto">
    <h1>Musicians to reach out to</h1>
    <p style="color:#9b95b4">Living, still working (a credit in the last 10 years), most records first. Send them their page and ask them to share it.
    Shares so far: ${shares.total} (${Object.entries(shares.by).map(([k, v]) => `${escapeAttr(k)} ${v}`).join(', ') || 'none yet'}).</p>
    <table class="tracks"><tr><th>Name</th><th>Records</th><th>Last</th><th>Page</th><th>Card</th></tr>
    ${rows.map((r) => `<tr><td>${escapeAttr(r.name)}${r.note ? ` <span style="color:#9b95b4">(${escapeAttr(r.note)})</span>` : ''}</td><td>${r.records}</td><td>${r.lastYear || ''}</td>
      <td><a href="/artist/${r.id}?ref=outreach">page</a></td><td><a href="/card/artist/${r.id}.png">card</a></td></tr>`).join('')}
    </table></body></html>`);
});

let goalCache = { at: 0, host: '', data: null }; // see analyticsSummary: heavy queries, cached 10 min
// Work the numbers out in the background (a minute after start, then every
// 10 minutes) so opening /analytics never waits on them, even after a restart.
function warmAnalytics() {
  try {
    timed('analytics summary', () => analyticsSummary());
    const host = goalCache.host || 'albumverse.com';
    goalCache = { at: Date.now(), host, data: timed('analytics goals', () => goalSummary(30, host)) };
  } catch (e) { console.log('analytics warm-up failed: ' + e.message); }
}
// Once: re-check the last 30 days for crawlers that only followed internal links.
setTimeout(() => {
  try { const n = timed('crawler backfill', () => backfillInternalOnlyOnce()); if (n) console.log(`bots: ${n} internal-link crawler views from the last 30 days re-marked`); }
  catch (e) { console.log('internal-link bot backfill failed: ' + e.message); }
}, 45 * 1000).unref();
setTimeout(() => { warmAnalytics(); setInterval(warmAnalytics, 9 * 60 * 1000).unref(); }, 60 * 1000).unref();
app.get('/analytics', requireAnalyticsAuth, (req, res) => {
  const s = analyticsSummary();
  const host = req.get('host') || 'albumverse.com';
  if (!goalCache.data || (goalCache.host !== host && !/albumverse\.com$/.test(host))) goalCache = { at: Date.now(), host, data: goalSummary(30, host) };
  const g = goalCache.data;
  const dbStats = stats();
  const row = (label, n) => `<tr><td>${escapeAttr(label)}</td><td>${n}</td></tr>`;
  const html = `<!doctype html><html><head><meta charset="utf-8" />
    <title>Albumverse Analytics</title>
    <style>
      body { font-family: -apple-system, sans-serif; background: #0c0a18; color: #ece9f7; padding: 32px; max-width: 900px; margin: 0 auto; }
      h1 { margin-bottom: 4px; } h2 { margin-top: 32px; color: #a78bfa; font-size: 15px; text-transform: uppercase; letter-spacing: 0.5px; }
      table { width: 100%; border-collapse: collapse; margin-top: 8px; }
      td { padding: 6px 8px; border-bottom: 1px solid #2c2748; font-size: 14px; }
      .stat-row { display: flex; gap: 32px; margin-top: 12px; }
      .stat { background: #171429; border: 1px solid #2c2748; border-radius: 8px; padding: 16px 20px; }
      .stat .n { font-size: 28px; font-weight: 800; } .stat .l { color: #9d97b8; font-size: 12px; }
    </style></head><body>
    <h1>Albumverse Analytics</h1>
    <h2>60-day test · last 30 days</h2>
    <div class="stat-row">
      <div class="stat"><div class="n">${g.organic.toLocaleString()} <span style="font-size:14px;color:#9d97b8">/ ${g.targets.organic.toLocaleString()}</span></div><div class="l">visits from search engines</div></div>
      <div class="stat"><div class="n">${g.totalActions.toLocaleString()} <span style="font-size:14px;color:#9d97b8">/ ${g.targets.actions}</span></div><div class="l">actions (search, credit &amp; outbound clicks, shares)</div></div>
      <div class="stat"><div class="n" style="font-size:18px;padding-top:8px">${escapeAttr(g.verdict)}</div><div class="l">where it stands</div></div>
    </div>
    <p style="color: #6b6584; font-size: 12px; margin-top: 10px;">
      Keep: 1,500+ search visits and 100+ actions. Change: visits but under 100 actions. Freeze: under 750 search visits.
      Landings by source: search ${g.organic}, social ${g.social}, YouTube ${g.youtube}, direct ${g.direct}, internal ${g.internal}, other ${g.other}.
      Actions: ${Object.entries(g.actions).map(([k, v]) => `${escapeAttr(k)} ${v}`).join(', ') || 'none yet'}.
    </p>
    ${(() => {
      const d = directBreakdown(30);
      const row = (items, key = 'n') => items.map((x) => `${escapeAttr(String(x.k))} ${x[key]}`).join(' · ') || 'none';
      return `<h2>Direct visits: who are they? (30 days)</h2>
    <p style="color:#9b95b4;font-size:13px;line-height:1.7">
      Pages: ${row(d.pageType)}<br>
      Devices: ${row(d.device)}<br>
      Pages per visitor: ${d.perVisitor.map((x) => `${x.k}: ${x.visitors} visitors (${x.views} views)`).join(' · ') || 'none'}<br>
      By hour (UTC): ${d.hours.map((x) => `${x.h}h ${x.n}`).join(' · ')}
    </p>
    <table><tr><th>Busiest direct visitors</th><th>Views</th><th>Days</th><th>Pages</th></tr>
      ${d.top.map((t) => `<tr><td style="font-size:11px">${escapeAttr(t.ua)}</td><td>${t.views}</td><td>${t.days}</td><td>${t.pages}</td></tr>`).join('')}
    </table>`;
    })()}
    <h2>Top landing pages from search (30 days)</h2>
    <table>${g.organicPages.map((p) => row(p.path, p.n)).join('') || '<tr><td>No search visits logged yet</td></tr>'}</table>
    <h2>Top outbound clicks (30 days)</h2>
    <table>${g.topOutbound.map((o) => row(o.detail, o.n)).join('') || '<tr><td>None yet</td></tr>'}</table>
    <h2>All traffic</h2>
    <div class="stat-row">
      <div class="stat"><div class="n">${s.today}</div><div class="l">views today</div></div>
      <div class="stat"><div class="n">${s.last7d}</div><div class="l">views (7 days)</div></div>
      <div class="stat"><div class="n">${s.totalViews}</div><div class="l">views all-time</div></div>
      <div class="stat"><div class="n">${dbStats.albums.toLocaleString()}</div><div class="l">albums in db</div></div>
    </div>
    <p style="color: #6b6584; font-size: 12px; margin-top: 10px;">
      All numbers above are human traffic only (bots/crawlers/scanners filtered out by user-agent and telltale referrers).
      Separately: ${s.botViewsLast7d} bot views in the last 7 days, ${s.botViewsTotal} in the last 14
      &mdash; that's mostly search engines indexing the site, which is a good sign, not a problem.
    </p>
    <h2>Signed-up users</h2>
    <div class="stat-row">
      <div class="stat"><div class="n">${s.usersToday}</div><div class="l">signups today</div></div>
      <div class="stat"><div class="n">${s.usersLast7d}</div><div class="l">signups (7 days)</div></div>
      <div class="stat"><div class="n">${s.totalUsers.toLocaleString()}</div><div class="l">accounts all-time</div></div>
    </div>
    <h2>Recent signups</h2>
    <table>${s.recentSignups.map((u) => row(u.username, u.createdAt)).join('') || '<tr><td>No signups yet</td></tr>'}</table>
    <h2>Daily views (last 14 days)</h2>
    <table>${s.dailyCounts.map((d) => row(d.day, d.n)).join('')}</table>
    <h2>Top albums / artists (30 days)</h2>
    <table>${s.topPages.map((p) => row(p.label || p.path, p.n)).join('') || '<tr><td>No data yet</td></tr>'}</table>
    <h2>Top searches (30 days)</h2>
    <table>${s.topSearches.map((q) => row(q.query, q.n)).join('') || '<tr><td>No data yet</td></tr>'}</table>
    <h2>Top referrers (30 days)</h2>
    <table>${s.topReferrers.map((r) => row(r.referrer, r.n)).join('') || '<tr><td>No data yet</td></tr>'}</table>
    <h2>Top user-agents (last 2 days)</h2>
    <table>${s.topUserAgents.map((u) => row(`${u.userAgent} (${u.distinctPaths} distinct pages)`, u.n)).join('') || '<tr><td>No data yet</td></tr>'}</table>
  </body></html>`;
  res.send(html);
});

// Temporary diagnostic route for building the YouTube Shorts pipeline (see
// youtubeShort.js) - lets us manually trigger a real render against
// production (real cover art, real ElevenLabs narration) and download the
// result to sanity-check it, before the YouTube upload step exists to do
// that automatically. Safe to hit repeatedly: it reuses the same "already
// covered" dedup check the eventual daily job will use, but never calls
// recordShortPosted, so testing doesn't burn through real content.
// TODO: remove this route once the daily job posts to YouTube on its own.
app.get('/admin/render-test-short', requireAnalyticsAuth, async (req, res) => {
  let result;
  try {
    result = await buildDailyShort();
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
  if (result.skipped) {
    return res.json({ rendered: false, reason: result.reason });
  }
  res.download(result.outPath, 'albumverse-short.mp4', (err) => {
    fs.rm(path.dirname(result.outPath), { recursive: true, force: true }, () => {});
    if (err) console.error('test short download failed:', err.message);
  });
});

// Same idea as /admin/render-test-short, but exercises the actual YouTube
// upload too - always as an unlisted-from-search "private" video (visible
// only in your own Studio) rather than the real job's "public", specifically
// so testing this route can never spam real subscribers/search results.
// TODO: remove this route once the daily job uploads on its own.
app.get('/admin/upload-test-short', requireAnalyticsAuth, async (req, res) => {
  let result;
  try {
    result = await buildDailyShort();
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
  if (result.skipped) {
    return res.json({ uploaded: false, reason: result.reason });
  }
  try {
    const videoBuffer = fs.readFileSync(result.outPath);
    const { videoId, error: uploadError } = await uploadShort(videoBuffer, {
      title: result.title,
      description: result.description,
      privacyStatus: 'private',
    });
    if (!videoId) {
      return res.json({ uploaded: false, reason: `Render succeeded but upload failed: ${uploadError}` });
    }
    res.json({ uploaded: true, videoId, studioUrl: `https://studio.youtube.com/video/${videoId}/edit` });
  } finally {
    fs.rm(path.dirname(result.outPath), { recursive: true, force: true }, () => {});
  }
});

// Post a "Remembering ..." Short right now for a big death, instead of
// waiting for Wikidata to catch up. Browser-friendly GET (admin login):
//   /admin/tribute?name=Andy Taylor&band=Duran Duran&died=2026-11-23
//     &role=founding guitarist&note=He co-wrote Rio and Hungry Like the Wolf
// Optional: mbid= (if the name matches more than one person), privacy=private
// (upload to your Studio only), dry=1 (download the video, don't upload),
// force=1 (post even if a tribute already went out).
// Weekly long-form episode ("This Week in Music History").
// The work runs in a separate process (weeklyJob.js) so it can never block
// the site; this route starts it and reports on it.
//   /admin/weekly                 status, and the last preview/post result
//   /admin/weekly?preview=1       build this week's script (no video, no upload)
//   /admin/weekly?post=1          render and upload (unlisted unless privacy=public|private)
// Optional: date=YYYY-MM-DD (any day in the week), force=1 (post again).
const weekly = { running: null, last: null };
function startWeeklyJob(mode, { date, privacy, force } = {}) {
  if (weekly.running) return false;
  const args = [mode, date || '', privacy || '', force ? 'force' : ''];
  const child = fork(path.join(__dirname, 'weeklyJob.js'), args, { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  weekly.running = { mode, startedAt: new Date().toISOString(), pid: child.pid };
  const kill = setTimeout(() => child.kill('SIGKILL'), 40 * 60 * 1000);
  let reply = null;
  child.on('message', (m) => { reply = m; });
  child.on('exit', (code) => {
    clearTimeout(kill);
    weekly.last = { mode, startedAt: weekly.running.startedAt, finishedAt: new Date().toISOString(),
      ...(reply || { ok: false, error: `stopped without a result (exit ${code})` }) };
    weekly.running = null;
    console.log(`weekly ${mode}:`, weekly.last.ok ? (weekly.last.result?.url || weekly.last.result?.reason || 'done') : weekly.last.error);
  });
  return true;
}
app.get('/admin/weekly', requireAnalyticsAuth, (req, res) => {
  const q = req.query;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(q.date || '')) ? q.date : '';
  let started = false;
  if (q.post) started = startWeeklyJob('post', { date, privacy: q.privacy, force: !!q.force });
  else if (q.preview || (!weekly.running && !weekly.last)) started = startWeeklyJob('preview', { date });
  res.json({
    started, running: weekly.running,
    note: weekly.running ? 'Working in the background. Refresh this page in a minute or two.' : undefined,
    last: weekly.last,
  });
});
// Mondays from 13:00 UTC (8am ET), checked hourly; the job itself skips a week already posted.
function startWeeklyPoster() {
  const check = () => {
    const now = new Date();
    if (now.getUTCDay() === 1 && now.getUTCHours() >= 13) startWeeklyJob('post');
  };
  setInterval(check, 60 * 60 * 1000).unref();
  check();
}

app.get('/admin/tribute', requireAnalyticsAuth, async (req, res) => {
  const q = req.query;
  const died = String(q.died || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(died)) return res.status(400).json({ error: 'died=YYYY-MM-DD is required' });
  let band = null;
  if (q.band) {
    [band] = findArtistByExactName(String(q.band));
    if (!band) return res.status(404).json({ error: `Band "${q.band}" isn't on Albumverse` });
  }
  // Undo: clear a death date set by mistake.
  if (q.clear && q.mbid) {
    const a = getArtistLocal(String(q.mbid));
    if (!a) return res.status(404).json({ error: 'not found' });
    setArtistLifespan(a.id, { type: a.type, bornDate: a.bornDate, diedDate: null });
    return res.json({ cleared: true, name: a.name });
  }
  let personId = q.mbid ? String(q.mbid) : null;
  if (!personId && band) {
    // The band's own member list on MusicBrainz is the reliable way to tell
    // two people with the same name apart (e.g. Duran Duran's Andy Taylor vs
    // Iron Maiden's manager Andy Taylor).
    try {
      const data = await mbFetch(`https://musicbrainz.org/ws/2/artist/${band.id}?inc=artist-rels&fmt=json`);
      const want = String(q.name || '').toLowerCase();
      const member = (data.relations || []).find((r) => r.type === 'member of band' && String(r.artist?.name || '').toLowerCase() === want);
      if (member) personId = member.artist.id;
    } catch (err) {
      return res.status(502).json({ error: `MusicBrainz lookup failed: ${err.message}` });
    }
    if (!personId) return res.status(404).json({ error: `No member of ${band.name} named "${q.name}" on MusicBrainz; add mbid=` });
  }
  if (!personId) {
    const matches = findArtistByExactName(String(q.name || ''));
    if (matches.length !== 1) return res.status(409).json({ error: 'Add band= or mbid= to say which person', matches });
    personId = matches[0].id;
  }
  if (!getArtistLocal(personId)) {
    // Not on the site yet: add them with their own albums first.
    await importNotableDeaths([{ mbid: personId, diedDate: died, links: 999 }], { tried: () => false, markTried: () => {} });
  }
  const local = getArtistLocal(personId);
  if (!local) return res.status(404).json({ error: `mbid ${personId} isn't on Albumverse` });
  if (alreadyTributed(personId) && !q.force && !q.dry && q.privacy !== 'private') return res.json({ uploaded: false, reason: `A tribute for ${local.name} already went out. Add force=1 to post another.` });

  const person = { id: personId, name: local.name, bornDate: local.bornDate, imageUrl: artistImages([personId], 1)[0] || null };
  const script = tributeScript({
    person, band, diedDate: died, role: q.role ? String(q.role) : '', note: q.note ? String(q.note) : '',
    bandCovers: band ? artistAlbumCoversForRetrospective(band.id, 4) : [],
    ownCovers: artistAlbumCoversForRetrospective(personId, 2),
  });
  if (!script.imageUrls.length) return res.json({ uploaded: false, reason: 'No photo or album covers to show' });

  const result = await renderShort(script).catch((err) => ({ skipped: true, reason: err.message }));
  if (result.skipped) return res.json({ uploaded: false, reason: result.reason, narration: script.narration });
  const cleanup = () => fs.rm(path.dirname(result.outPath), { recursive: true, force: true }, () => {});
  if (q.dry) {
    res.set('X-Tribute-For', `${local.name} (${personId})`);
    return res.download(result.outPath, `tribute-${local.name.replace(/[^a-z0-9]+/gi, '-')}.mp4`, cleanup);
  }
  const privacyStatus = q.privacy === 'private' ? 'private' : 'public';
  const claimed = privacyStatus === 'public' && !q.force;
  if (claimed && !claimTribute(personId)) {
    cleanup();
    return res.json({ uploaded: false, reason: `A tribute for ${local.name} already went out or is uploading right now. Add force=1 to post another.` });
  }
  try {
    const { videoId, error } = await uploadShort(fs.readFileSync(result.outPath), { title: result.title, description: result.description, privacyStatus });
    if (!videoId) return res.json({ uploaded: false, reason: `Upload failed: ${error}` });
    if (privacyStatus === 'public') {
      setArtistLifespan(personId, { type: 'Person', bornDate: local.bornDate, diedDate: died });
      recordShortPosted('in_memoriam_yt', personId);
    }
    res.json({ uploaded: true, privacyStatus, title: result.title, narration: script.narration, watch: `https://youtube.com/shorts/${videoId}`, studio: `https://studio.youtube.com/video/${videoId}/edit` });
  } finally {
    if (claimed) releaseTribute(personId);
    cleanup();
  }
});

// Manually triggers the Wikidata death check (see wikidataDeaths.js) instead
// of waiting up to its own 4-hour interval - useful right after importing an
// artist whose death is already public knowledge, so it doesn't sit unposted
// until the next scheduled pass. A genuinely new match posts for real
// (publicly) on both platforms, same as the scheduled check would.
app.get('/admin/check-deaths-now', requireAnalyticsAuth, async (req, res) => {
  const result = await checkForDeaths();
  res.json(result);
});

// For the rare case where an artist's first Wikipedia bio/image lookup
// (triggered reactively by a page view, or proactively by wikidataDeaths.js
// right after a death is detected) genuinely finds nothing - bio gets cached
// as '' specifically so the site never re-hits Wikipedia on every view of a
// legitimately bio-less stub artist, but that's indistinguishable from a
// one-off lookup failure (a transient Wikipedia hiccup, a disambiguation
// miss) without this. Takes ?name= rather than an mbid since that's what's
// on hand when poking at this from a browser. Force-retries regardless of
// current bio state, unlike the reactive lookup's needsLookup check.
app.get('/admin/refresh-bio', requireAnalyticsAuth, async (req, res) => {
  const name = (req.query.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Provide ?name=' });

  const matches = findArtistsByName(name);
  if (!matches.length) return res.status(404).json({ error: `No artist matching "${name}".` });
  if (matches.length > 1) {
    return res.json({ ambiguous: true, matches: matches.map((m) => ({ id: m.id, name: m.name, disambiguation: m.disambiguation })) });
  }

  const artist = matches[0];
  try {
    const found = await getArtistBio(artist.name, artist.disambiguation);
    setArtistBio(artist.id, found || { bio: '', imageUrl: null, wikiUrl: null });
    res.json({ id: artist.id, name: artist.name, found: !!found, imageUrl: found?.imageUrl || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Albumverse running at http://localhost:${PORT}`);
  console.log('Database:', stats());
  launchSeedImports();
  startSocialPoster();
  // Paused by default (council, Nov 2026): it needs a manual YouTube re-login every week and
  // has no measured return. Set YOUTUBE_SHORTS=on in Railway to turn it back on.
  startPersonEnricher();
  // Re-check stored traffic for scrapers now and every 15 minutes (catches
  // anything the live checks missed, e.g. across a restart).
  const reclass = () => runBotRecheck();
  setTimeout(reclass, 20000).unref();
  setInterval(reclass, 15 * 60000).unref();
  startSongCreditsRefresh();
  if (process.env.YOUTUBE_SHORTS === 'on') startYoutubePoster();
  else console.log('YouTube Shorts poster paused (set YOUTUBE_SHORTS=on to enable)');
  if (process.env.YOUTUBE_WEEKLY === 'on') startWeeklyPoster();
  startWikidataDeathCheck();
});
