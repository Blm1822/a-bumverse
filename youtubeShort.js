// Daily YouTube Short: same "one most-newsworthy thing" cascade as
// socialPoster.js (In Memoriam > On This Day > Trending), rendered as a
// vertical video instead of a text post. Content types use a "_yt" suffix
// so this doesn't share dedup state with the Bluesky poster - hasPostedAboutItem()
// isn't platform-scoped, so without the suffix the two posters would "steal"
// content from each other (whichever platform posts about an item first
// would block the other from ever covering it).
//
// Upload is wired up (see youtube.js) and checkAndPostShort() below does
// both the render and the real public upload on its hourly schedule. For a
// manual, safe-to-repeat check of the pipeline against production, see the
// /admin/render-test-short (render only) and /admin/upload-test-short
// (render + upload as a private video) routes in server.js instead.

import { verifiedDeath } from './wiki.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { nextTribute } from './tributePicks.js';
import { inMemoriam, onThisDayAlbumsForSocial, trendingAlbumsForSocial, hasPostedToday, hasPostedAboutItem, recordSocialPost, artistAlbumCoversForRetrospective, peopleForShort, albumsForCreditsShort, artistImages, getArtistLocal, getAlbumLocal, getPersonCredits, albumViewCounts } from './db.js';
import { personCreditGroups, summarizeCredits } from './credits.js';
import { rankAlbums } from './weeklyEpisode.js';
import { personShort, albumShort, rotation } from './shortScripts.js';
import { synthesizeSpeech } from './elevenlabs.js';
import { renderVideo, getAudioDurationSeconds } from './video.js';
import { uploadShort } from './youtube.js';

const SITE_URL = process.env.SITE_URL || 'https://albumverse.com';
const PLATFORM = 'youtube';
const MUSIC_DIR = path.join(new URL('.', import.meta.url).pathname, 'assets', 'music');
const END_PADDING_SECONDS = 1.5; // breathing room after narration ends before the video cuts

function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

// Same "no API key, just a search URL" approach as public/app.js's own
// listenLinks() (and socialPoster.js's matching helper) - Spotify alone to
// keep the description's first line short even though YouTube itself has no
// character limit worth worrying about here.
function spotifySearchUrl(query) {
  return `https://open.spotify.com/search/${encodeURIComponent(query)}`;
}

// First-second hooks (see video.js): the name and years for a tribute,
// "45 years ago today" for an anniversary.
export function tributeHook(name, born, died) {
  const years = born && died ? `${born}–${died}` : died ? `died ${died}` : '';
  return years ? `${name}\n${years}` : name;
}
export function yearsAgoHook(year, now = new Date()) {
  if (!/^\d{4}$/.test(String(year || ''))) return '';
  const n = now.getUTCFullYear() - Number(year);
  return Number.isFinite(n) && n > 0 ? `${n} year${n === 1 ? '' : 's'} ago today` : '';
}

async function inMemoriamScript() {
  // Best-known unposted death of the last 14 days that Wikipedia confirms (tributePicks.js).
  const pick = await nextTribute((id) => hasPostedAboutItem('in_memoriam_yt', id));
  if (!pick) return null;
  const { artist, check } = pick;
  const year = artist.diedDate ? artist.diedDate.slice(0, 4) : '';
  // Their own photo first (if we have one), then a career-spanning run of
  // album covers - a retrospective feel rather than one static image.
  const albumCovers = artistAlbumCoversForRetrospective(artist.id, 4);
  const imageUrls = [artist.imageUrl || check.imageUrl, ...albumCovers].filter(Boolean);
  // Returning a truthy-but-imageless object here would make
  // `inMemoriamScript() || onThisDayScript() || trendingScript()` in
  // buildDailyShort() short-circuit on this pick forever - since a never-
  // successfully-posted item never satisfies hasPostedAboutItem, the same
  // imageless artist would keep winning inMemoriam(1) and blocking On This
  // Day/Trending from ever getting a turn until a newer death displaces
  // them. Returning null instead lets the cascade actually fall through.
  if (!imageUrls.length) {
    console.log(`In Memoriam YouTube pick "${artist.name}" has no usable images - falling through to On This Day/Trending.`);
    return null;
  }
  const born = artist.bornDate ? artist.bornDate.slice(0, 4) : '';
  return {
    hook: tributeHook(artist.name, born, year),
    title: `Remembering ${artist.name}`,
    subtitle: year ? `d. ${year}` : '',
    narration: `Remembering ${artist.name}${year ? `, who passed away in ${year}` : ''}. Explore their full discography on albumverse.com.`,
    imageUrls,
    contentType: 'in_memoriam_yt',
    itemId: artist.id,
    url: `${SITE_URL}/artist/${artist.id}?ref=yt`,
    listenUrl: spotifySearchUrl(artist.name),
  };
}

function onThisDayScript() {
  // Classical excluded (see the matching note in socialPoster.js's
  // onThisDayPost()) - not filtered on the site's own On This Day page,
  // only here.
  // The most recognisable album released on this date (seed-list artists and
  // what visitors look at most), not just the newest: a 2004 Japanese single
  // drew a fraction of what a classic does.
  const albums = onThisDayAlbumsForSocial(60).filter((a) => a.coverArtUrl && (!a.type || a.type === 'Album'));
  const album = rankAlbums(albums, albumViewCounts(albums.map((a) => a.id))).find((a) => !hasPostedAboutItem('on_this_day_yt', a.id));
  if (!album) return null;
  const imageUrls = [album.coverArtUrl].filter(Boolean);
  // Same reasoning as inMemoriamScript() above - fall through to Trending
  // rather than dead-ending on a coverless pick.
  if (!imageUrls.length) {
    console.log(`On This Day YouTube pick "${album.title}" has no cover art - falling through to Trending.`);
    return null;
  }
  const year = (album.date || '').slice(0, 4);
  return {
    hook: yearsAgoHook(year),
    title: `On This Day: ${album.title}`,
    subtitle: `${album.artist} · ${year}`,
    narration: `On this day in ${year}, ${album.artist} released "${album.title}." See the full tracklist and credits on albumverse.com.`,
    imageUrls,
    contentType: 'on_this_day_yt',
    itemId: album.id,
    url: `${SITE_URL}/album/${album.id}?ref=yt`,
    listenUrl: spotifySearchUrl(`${album.artist} ${album.title}`),
  };
}

// Credits-themed formats (shortScripts.js): what makes Albumverse different.
function personCreditsScript() {
  for (const p of peopleForShort(10)) {
    const person = getArtistLocal(p.id);
    if (!person) continue;
    const script = personShort(person, personCreditGroups(person, getPersonCredits(p.id)), SITE_URL);
    if (script) return { ...script, listenUrl: spotifySearchUrl(person.name) };
  }
  return null;
}

function albumCreditsScript() {
  for (const a of albumsForCreditsShort(10)) {
    const album = getAlbumLocal(a.id);
    if (!album || !album.coverArtUrl) continue;
    const groups = summarizeCredits(album);
    const ids = groups.flatMap((g) => g.people.map((x) => x.mbid)).filter(Boolean);
    const script = albumShort(album, groups, SITE_URL, artistImages(ids, 3));
    if (script) return { ...script, listenUrl: spotifySearchUrl(`${album.artist} ${album.title}`) };
  }
  return null;
}

function trendingScript() {
  const [album] = trendingAlbumsForSocial(1);
  if (!album || !album.views || hasPostedAboutItem('trending_yt', album.id)) return null;
  const imageUrls = [album.coverArtUrl].filter(Boolean);
  if (!imageUrls.length) {
    console.log(`Trending YouTube pick "${album.title}" has no cover art - nothing left to fall through to today.`);
    return null;
  }
  return {
    title: `Trending: ${album.title}`,
    subtitle: album.artist,
    narration: `Trending on Albumverse this week: "${album.title}" by ${album.artist}. See what listeners are saying.`,
    imageUrls,
    contentType: 'trending_yt',
    itemId: album.id,
    url: `${SITE_URL}/album/${album.id}?ref=yt`,
    listenUrl: spotifySearchUrl(`${album.artist} ${album.title}`),
  };
}

async function downloadToTemp(url, tmpDir, index) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`image fetch ${res.status}`);
  const ext = path.extname(new URL(url).pathname) || '.jpg';
  const dest = path.join(tmpDir, `cover${index}${ext}`);
  await fs.writeFile(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

async function pickMusicTrack() {
  const files = (await fs.readdir(MUSIC_DIR).catch(() => []))
    .filter((f) => /\.(mp3|m4a|wav)$/i.test(f));
  if (!files.length) return null;
  return path.join(MUSIC_DIR, files[Math.floor(Math.random() * files.length)]);
}

// Distinguishable stand-in for "nothing happened, and here's specifically
// why" - plain `null` couldn't carry that, which made both admin diagnostic
// routes in server.js dead-end at a generic "see server logs" no matter which
// of several very different causes (nothing new to cover vs. ElevenLabs down
// vs. no music track vs. every image download failing) was actually behind
// it. skipped() stays close to a boolean falsy check (`if (!result)` still
// worked before; callers now check `result.skipped` instead) while giving
// both admin routes and checkAndPostShort's own error log a real reason.
function skipped(reason) {
  return { skipped: true, reason };
}

/**
 * Picks today's content (if any, and if not already covered), synthesizes
 * narration, and renders the finished vertical video. Returns
 * { skipped: false, outPath, contentType, itemId, url } on success, or
 * { skipped: true, reason } if there's nothing to post today,
 * credentials/assets aren't configured, or something failed - mirrors
 * socialPoster.js's "never force filler, never throw" shape.
 */
export async function buildDailyShort() {
  // A death is a one-time, time-sensitive event worth posting about the
  // moment it's detected - not something that should wait until tomorrow
  // just because an On This Day/Trending pick already went out today.
  // Checked ahead of and regardless of the daily cap below;
  // hasPostedAboutItem still guarantees the same artist never posts twice.
  // Each picker function returns null (not a truthy-but-imageless object)
  // when it can't produce usable images, so an imageless top pick correctly
  // falls through to the next option instead of dead-ending the cascade -
  // see the comment in inMemoriamScript() for why that distinction matters.
  // Daily format rotates person -> album credits -> On This Day (shortScripts.rotation), each
  // falling through to the others and then Trending if it has nothing new.
  const pickers = { person: personCreditsScript, album: albumCreditsScript, on_this_day: onThisDayScript };
  const daily = () => {
    for (const k of rotation()) {
      const s = pickers[k]();
      if (s) return s;
    }
    return trendingScript();
  };
  const script = (await inMemoriamScript()) || (hasPostedToday(PLATFORM, todayUTC()) ? null : daily());
  if (!script) return skipped('Nothing new to cover today (already posted about everything current In Memoriam/On This Day/Trending picks have to offer, or none of today\'s picks have usable images).');
  return renderShort(script);
}

// Narration + images + music -> a vertical video on disk. Shared by the
// daily cascade and the manual tribute route.
export async function renderShort(script) {
  const musicPath = await pickMusicTrack();
  if (!musicPath) return skipped('No royalty-free background tracks in assets/music/ - see assets/music/README.md.');

  const tmpDir = path.join(os.tmpdir(), `albumverse-short-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
  await fs.mkdir(tmpDir, { recursive: true });

  try {
    const { audio: narrationAudio, error: narrationError } = await synthesizeSpeech(script.narration);
    if (!narrationAudio) return skipped(`ElevenLabs narration failed: ${narrationError}`);

    const narrationPath = path.join(tmpDir, 'narration.mp3');
    await fs.writeFile(narrationPath, narrationAudio);

    // A stale/broken cover art URL shouldn't sink the whole render when
    // other images are fine - keep whichever ones actually downloaded.
    const downloads = await Promise.allSettled(
      script.imageUrls.map((url, i) => downloadToTemp(url, tmpDir, i))
    );
    const imagePaths = downloads.filter((d) => d.status === 'fulfilled').map((d) => d.value);
    if (!imagePaths.length) return skipped(`Picked "${script.title}" but every one of its ${script.imageUrls.length} image URL(s) failed to download.`);

    const narrationSeconds = await getAudioDurationSeconds(narrationPath);
    const outPath = path.join(tmpDir, 'short.mp4');

    await renderVideo({
      imagePaths,
      title: script.title,
      subtitle: script.subtitle,
      hook: script.hook,
      narrationPath,
      musicPath,
      durationSeconds: narrationSeconds + END_PADDING_SECONDS,
      outPath,
    });

    return {
      skipped: false,
      outPath,
      contentType: script.contentType,
      itemId: script.itemId,
      url: script.url,
      title: script.title,
      description: `${script.narration}\n\nFull credits: ${script.url}\nListen: ${script.listenUrl}\n\n#music #credits #shorts`,
    };
  } catch (err) {
    console.error('daily short render failed:', err.message);
    await fs.rm(tmpDir, { recursive: true, force: true });
    return skipped(`Render threw: ${err.message}`);
  }
}

// Call once the render is confirmed uploaded, so tomorrow's cascade moves on
// to the next thing rather than re-picking the same item.
export function recordShortPosted(contentType, itemId) {
  recordSocialPost(PLATFORM, todayUTC(), contentType, itemId);
}

export async function checkAndPostShort() {
  let result;
  try {
    result = await buildDailyShort();
    if (result.skipped) {
      console.log('daily short skipped:', result.reason);
      return;
    }

    const isTribute = result.contentType === 'in_memoriam_yt';
    if (isTribute && !claimTribute(result.itemId)) {
      console.log(`In Memoriam: ${result.title} is already posted or being posted - not uploading a second copy`);
      return;
    }
    try {
      const videoBuffer = await fs.readFile(result.outPath);
      const { videoId, error: uploadError } = await uploadShort(videoBuffer, {
        title: result.title,
        description: result.description,
        privacyStatus: 'public',
      });
      if (videoId) recordShortPosted(result.contentType, result.itemId);
      else console.log('daily short rendered but upload failed:', uploadError);
    } finally {
      if (isTribute) releaseTribute(result.itemId);
    }
  } catch (err) {
    console.error('daily short post check failed:', err.message);
  } finally {
    if (result && !result.skipped) await fs.rm(path.dirname(result.outPath), { recursive: true, force: true }).catch(() => {});
  }
}

// Checked hourly rather than on a precise schedule - same reasoning as
// socialPoster.js: simpler than a cron dependency, and "sometime in the
// hour after boot, then every hour after" is good enough for a once-a-day
// upload.
export function startYoutubePoster() {
  checkAndPostShort();
  setInterval(checkAndPostShort, 60 * 60 * 1000).unref();
}

// ---------------------------------------------------------------- tribute now
// A hand-triggered "Remembering ..." Short for a big death, without waiting
// for Wikidata to record it (often hours or a day behind the news). Uses the
// band's classic covers, since a band member's own solo records are rarely
// the ones people know. Sets the death date on the site too, so the person
// shows up in In Memoriam, and records the post so the automatic tribute
// doesn't repeat it later.
const fmtDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export function ageAt(born, died) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(born || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(died || ''))) return null;
  const [by, bm, bd] = born.split('-').map(Number), [dy, dm, dd] = died.split('-').map(Number);
  return dy - by - (dm < bm || (dm === bm && dd < bd) ? 1 : 0);
}
export function tributeScript({ person, band, diedDate, role, note, bandCovers = [], ownCovers = [] }) {
  const age = ageAt(person.bornDate, diedDate);
  const who = band ? `${person.name}${role ? `, ${role} of ${band.name}` : ` of ${band.name}`}` : person.name;
  const narration = [
    `Remembering ${who}, who passed away on ${fmtDate(diedDate)}${age ? `, at ${age}` : ''}.`,
    note ? String(note).trim().replace(/([^.!?])$/, '$1.') : '',
    'See every record he played on, wrote and produced on albumverse.com.',
  ].filter(Boolean).join(' ');
  const imageUrls = [person.imageUrl, ...bandCovers, ...ownCovers].filter(Boolean).slice(0, 6);
  return {
    hook: tributeHook(person.name, person.bornDate ? person.bornDate.slice(0, 4) : '', diedDate.slice(0, 4)),
    title: `Remembering ${person.name}${band ? ` of ${band.name}` : ''}`.slice(0, 95),
    subtitle: band ? band.name : '',
    narration,
    imageUrls,
    contentType: 'in_memoriam_yt',
    itemId: person.id,
    url: `${SITE_URL}/artist/${person.id}?ref=yt`,
    listenUrl: spotifySearchUrl(band ? `${person.name} ${band.name}` : person.name),
  };
}
export function alreadyTributed(mbid) {
  return hasPostedAboutItem('in_memoriam_yt', mbid);
}

// Tributes being uploaded right now. Rendering takes a minute or more, so the
// hourly poster and the manual /tribute route (or a browser re-sending a slow
// request) could each pass alreadyTributed() and both upload - which is how
// Frankie Valli went out twice. Claim just before uploading, release after.
const tributesInFlight = new Set();
export function claimTribute(mbid) {
  if (tributesInFlight.has(mbid) || alreadyTributed(mbid)) return false;
  tributesInFlight.add(mbid);
  return true;
}
export function releaseTribute(mbid) {
  tributesInFlight.delete(mbid);
}
