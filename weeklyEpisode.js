// "This Week in Music History": a weekly long-form (widescreen) YouTube
// episode. Shorts can't run pre- or mid-roll ads and their watch time doesn't
// count toward the Partner Program's 4,000 hours; a weekly 6-12 minute
// episode does both, and every Short that week can point to it with
// YouTube's "Related video" link.
//
// Segments: an intro, one album anniversary per day of the week (Monday to
// Sunday, the most recognisable album for each day), an In Memoriam segment
// for musicians who died in the past week, and an outro. Narration is written
// from verified facts only (writer.js) and voiced by ElevenLabs. Each segment
// is rendered widescreen and the segments are joined, with YouTube chapters
// in the description.
//
// Uploaded as UNLISTED by default (WEEKLY_PRIVACY) so it can be previewed
// before going public. Runs Mondays when YOUTUBE_WEEKLY=on; /admin/weekly
// previews or renders one on demand.

import fs from 'node:fs/promises';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { albumsOnMonthDay, deathsBetween, albumViewCounts, getAlbumLocal, getArtistLocal, getPersonCredits, artistImages, artistAlbumCoversForRetrospective, hasPostedAboutItem, recordSocialPost } from './db.js';
import { summarizeCredits, personCreditGroups } from './credits.js';
import { getArtistBio, getAlbumBlurb, verifiedDeath } from './wiki.js';
import { writeNarration } from './writer.js';
import { synthesizeSpeech } from './elevenlabs.js';
import { renderVideo, getAudioDurationSeconds, concatVideos } from './video.js';
import { uploadShort } from './youtube.js';

const SITE_URL = process.env.SITE_URL || 'https://albumverse.com';
const HERE = path.dirname(new URL(import.meta.url).pathname);
const MUSIC_DIR = path.join(HERE, 'assets', 'music');
const PAD = 1.2; // seconds of music after each segment's narration
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// ---------------------------------------------------------------- dates

const iso = (d) => d.toISOString().slice(0, 10);
// The Monday of the week containing `date` (UTC).
export function weekStart(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
}
export function weekDays(monday) {
  return DAYS.map((name, i) => {
    const d = new Date(monday.getTime() + i * 86400000);
    return { name, date: iso(d), mmdd: iso(d).slice(5) };
  });
}
const longDate = (s) => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthDay = (s) => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

// ---------------------------------------------------------------- picking

// Artists on the main seed list are the ones most viewers will know.
let seedNames = null;
export function seedArtists() {
  if (seedNames) return seedNames;
  try {
    // Every seed list: all of them are names most viewers will know.
    seedNames = new Set(readdirSync(HERE).filter((f) => /^artists(_expansion(_\d+)?)?\.txt$/.test(f))
      .flatMap((f) => readFileSync(path.join(HERE, f), 'utf8').split('\n'))
      .map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#')));
  } catch { seedNames = new Set(); }
  return seedNames;
}

// Most recognisable first: a seed-list artist, then page views, then older
// (a 40th anniversary beats a 7th).
export function rankAlbums(albums, views = {}, seeds = seedArtists(), year = new Date().getUTCFullYear()) {
  const score = (a) => {
    const artist = String(a.artist || '').toLowerCase();
    const age = year - Number(String(a.date).slice(0, 4));
    const round = age > 0 && age % 5 === 0 ? 3 : 0; // round-number anniversaries get a nudge
    return (seeds.has(artist) ? 100 : 0) + Math.min(60, (views[a.id] || 0) * 2) + Math.min(20, age / 2) + round;
  };
  return [...albums].sort((x, y) => score(y) - score(x));
}

export function pickWeek(monday, { onDay = albumsOnMonthDay, viewsOf = albumViewCounts, seeds = seedArtists() } = {}) {
  const year = monday.getUTCFullYear();
  const usedArtists = new Set();
  const out = [];
  for (const day of weekDays(monday)) {
    const albums = onDay(day.mmdd).filter((a) => Number(String(a.date).slice(0, 4)) < year);
    if (!albums.length) continue;
    const views = viewsOf(albums.map((a) => a.id));
    const pick = rankAlbums(albums, views, seeds, year).find((a) => !usedArtists.has(String(a.artist).toLowerCase()));
    if (!pick) continue;
    usedArtists.add(String(pick.artist).toLowerCase());
    out.push({ day, album: pick });
  }
  return out;
}

// ---------------------------------------------------------------- facts

const yearsAgo = (date, year) => year - Number(String(date).slice(0, 4));

function topCredits(album) {
  const groups = summarizeCredits(album);
  const pick = (key, n) => (groups.find((g) => g.key === key)?.people || []).slice(0, n)
    .map((p) => ({ name: p.name, roles: p.roles, mbid: p.mbid }));
  return { producers: pick('producers', 2), writers: pick('writers', 3), musicians: pick('musicians', 5), engineers: pick('engineering', 1) };
}

async function albumFacts(album, year) {
  const full = getAlbumLocal(album.id) || album;
  const credits = topCredits(full);
  const blurb = await getAlbumBlurb(album.title, album.artist).catch(() => null);
  return {
    album: album.title,
    artist: album.artist,
    released: longDate(album.date),
    anniversary: `${yearsAgo(album.date, year)} years`,
    label: full.label || null,
    tracks: (full.tracks || []).length || null,
    credits,
    wikipedia: blurb ? blurb.slice(0, 900) : null,
    genres: full.genres || [],
  };
}

async function personFacts(person) {
  const local = getArtistLocal(person.id) || person;
  const groups = personCreditGroups(local, getPersonCredits(person.id));
  const work = groups.slice(0, 3).map((g) => ({
    as: g.label, count: g.count,
    examples: g.items.filter((i) => i.type !== 'Single').slice(0, 4).map((i) => ({ title: i.title, by: i.by, year: String(i.date || '').slice(0, 4) || null })),
  }));
  const bio = await getArtistBio(person.name, local.disambiguation).catch(() => null);
  return {
    name: person.name,
    known_as: local.disambiguation || null,
    born: person.bornDate || null,
    died: person.diedDate || null,
    credits: work,
    wikipedia: bio?.bio ? bio.bio.slice(0, 900) : null,
  };
}

// Plain narration from the same facts, for when the writer isn't available.
export function albumFallback(f, dayName) {
  const people = [...f.credits.producers.map((p) => `produced by ${p.name}`), ...f.credits.musicians.slice(0, 2).map((p) => `with ${p.name}${p.roles[0] ? ` on ${p.roles[0]}` : ''}`)];
  return `${dayName} marks ${f.anniversary} since ${f.artist} released ${f.album}, on ${f.released}.`
    + (f.label ? ` It came out on ${f.label}.` : '')
    + (people.length ? ` The record was ${people.join(', ')}.` : '')
    + ` Every credit on it is on Albumverse.`;
}
export function personFallback(f) {
  const ex = f.credits[0]?.examples?.slice(0, 3).map((e) => `${e.title}${e.by && e.by !== f.name ? ` for ${e.by}` : ''}`) || [];
  return `We remember ${f.name}${f.known_as ? `, ${f.known_as}` : ''}${f.died ? `, who passed away on ${longDate(f.died)}` : ''}.`
    + (ex.length ? ` Their credits include ${ex.join(', ')}.` : '')
    + ` Their full body of work is on Albumverse.`;
}

const creditedCovers = (id, n) => [...new Set(getPersonCredits(id).filter((c) => c.rgId && c.rgType !== 'Single').map((c) => c.rgId))]
  .slice(0, n).map((rg) => `https://coverartarchive.org/release-group/${rg}/front-250`);

// ---------------------------------------------------------------- script

export async function buildEpisodeScript(now = new Date(), { maxStories = 7, maxMemoriam = 3 } = {}) {
  const monday = weekStart(now);
  const year = monday.getUTCFullYear();
  const days = weekDays(monday);
  const picks = pickWeek(monday).slice(0, maxStories);
  // Deaths in the 7 days before this Monday (plus today if mid-week).
  const from = iso(new Date(monday.getTime() - 7 * 86400000));
  const to = iso(new Date(Math.max(monday.getTime() - 86400000, Math.min(now.getTime(), monday.getTime() + 6 * 86400000))));
  // Only deaths Wikipedia confirms, for musicians (verifiedDeath in wiki.js).
  const lost = [];
  for (const p of deathsBetween(from, to, 12)) {
    if (lost.length >= maxMemoriam) break;
    const v = await verifiedDeath(p);
    if (v.ok) lost.push({ ...p, imageUrl: p.imageUrl || v.imageUrl });
  }

  const segments = [];
  const stories = [];
  for (const { day, album } of picks) {
    const facts = await albumFacts(album, year);
    const { text, by } = await writeNarration({ kind: 'album', facts, words: 120, fallback: albumFallback(facts, day.name) });
    const players = [...facts.credits.producers, ...facts.credits.musicians].map((p) => p.mbid).filter(Boolean);
    stories.push({ day: day.name, album: album.title, artist: album.artist });
    segments.push({
      kind: 'album', chapter: `${day.name}: ${album.artist} – ${album.title}`,
      title: `${album.title}`, subtitle: `${album.artist} · ${monthDay(album.date)}, ${String(album.date).slice(0, 4)} · ${facts.anniversary}`,
      narration: text, writtenBy: by,
      imageUrls: [album.coverArtUrl, ...artistImages(players.slice(0, 4), 2)].filter(Boolean),
      url: `${SITE_URL}/album/${album.id}?ref=yt-weekly`, itemId: album.id,
      musicStyle: musicStyle(facts.genres),
    });
  }
  const memoriam = [];
  for (const person of lost) {
    const facts = await personFacts(person);
    const { text, by } = await writeNarration({ kind: 'memoriam', facts, words: 170, fallback: personFallback(facts) });
    memoriam.push(person.name);
    const born = String(person.bornDate || '').slice(0, 4), died = String(person.diedDate || '').slice(0, 4);
    segments.push({
      kind: 'memoriam', chapter: `In Memoriam: ${person.name}`,
      title: `Remembering ${person.name}`, subtitle: [born && died ? `${born} – ${died}` : '', facts.known_as].filter(Boolean).join(' · '),
      narration: text, writtenBy: by,
      // Their photo, their own albums, else covers of records they're credited on (band members).
      imageUrls: [person.imageUrl, ...artistAlbumCoversForRetrospective(person.id, 4), ...creditedCovers(person.id, 4)].filter(Boolean).slice(0, 5),
      url: `${SITE_URL}/artist/${person.id}?ref=yt-weekly`, itemId: person.id,
    });
  }
  if (!segments.length) return null;

  const range = `${monthDay(days[0].date)} – ${monthDay(days[6].date)}`;
  const introFacts = { week: range, stories, in_memoriam: memoriam };
  const introFallback = `This week in music history, ${range}. ${stories.length} records celebrate an anniversary this week`
    + (memoriam.length ? `, and we remember ${memoriam.join(' and ')}.` : '.') + ` Let's get into it.`;
  const intro = await writeNarration({ kind: 'intro', facts: introFacts, words: 55, fallback: introFallback });
  segments.unshift({
    kind: 'intro', chapter: 'Intro', title: 'This Week in Music History', subtitle: range,
    narration: intro.text, writtenBy: intro.by,
    imageUrls: segments.filter((s) => s.kind === 'album').map((s) => s.imageUrls[0]).slice(0, 6),
  });
  segments.push({
    kind: 'outro', chapter: 'Outro', title: 'Every credit, on Albumverse', subtitle: 'albumverse.com',
    narration: `That's this week in music history. Every record in this episode, with every musician, writer and producer who made it, is on Albumverse dot com. Subscribe for the stories behind the albums, and we'll see you next week.`,
    writtenBy: 'template',
    imageUrls: segments.filter((s) => s.kind === 'album').map((s) => s.imageUrls[0]).slice(-3),
  });

  return {
    weekOf: iso(monday),
    title: `This Week in Music History: ${range}${memoriam.length ? ` · Remembering ${memoriam[0]}` : ''}`.slice(0, 100),
    segments,
  };
}

// "0:00 Intro" chapter lines for the description (YouTube turns them into chapters).
export function chapterLines(segments, durations) {
  let t = 0;
  return segments.map((s, i) => {
    const m = Math.floor(t / 60), sec = Math.floor(t % 60);
    const line = `${m}:${String(sec).padStart(2, '0')} ${s.chapter}`;
    t += durations[i];
    return line;
  });
}

export function episodeDescription(script, chapters) {
  const links = script.segments.filter((s) => s.url).map((s) => `${s.kind === 'memoriam' ? s.title : `${s.title} (${s.subtitle.split(' · ')[0]})`}: ${s.url}`);
  return [
    `The albums turning another year older this week, the people who made them, and the musicians we lost.`,
    '',
    ...chapters,
    '',
    'Full credits:',
    ...links,
    '',
    `Albumverse: every musician, writer and producer, on every album. ${SITE_URL}`,
    '',
    '#music #musichistory #albums',
  ].join('\n').slice(0, 4900);
}

// ---------------------------------------------------------------- render + post

async function musicTracks() {
  const files = (await fs.readdir(MUSIC_DIR).catch(() => [])).filter((f) => /\.(mp3|m4a|wav)$/i.test(f));
  return files.map((f) => path.join(MUSIC_DIR, f));
}

// Background music that fits the record: royalty-free instrumentals named by
// style (blues-*.mp3, rock-*.mp3, ...; see assets/music/README.md). The
// artists' own recordings can't be used: YouTube's Content ID would claim or
// block the episode.
export const MUSIC_STYLES = [
  ['metal', /metal|hardcore|grindcore|djent|nu metal/],
  ['hiphop', /hip hop|hip-hop|rap|trap|grime/],
  ['blues', /blues/],
  ['reggae', /reggae|ska|dub|dancehall|rocksteady/],
  ['jazz', /jazz|swing|bebop|bossa/],
  ['soul', /soul|funk|r&b|rhythm and blues|motown|disco|gospel/],
  ['country', /country|bluegrass|americana|honky/],
  ['folk', /folk|singer-songwriter|acoustic/],
  ['electronic', /electronic|house|techno|synth|edm|trance|ambient/],
  ['classical', /classical|baroque|orchestral|opera/],
  ['pop', /pop|schlager|europop|dance/],
  ['rock', /rock|punk|grunge|indie|alternative|new wave|beat/],
];
export function musicStyle(genres = []) {
  const g = genres.join(' | ').toLowerCase();
  return MUSIC_STYLES.find(([, re]) => re.test(g))?.[0] || null;
}
// Same style first (rotating so two segments don't repeat a track), else any track.
export function pickMusic(tracks, style, i) {
  const fit = style ? tracks.filter((t) => path.basename(t).toLowerCase().startsWith(style + '-')) : [];
  const pool = fit.length ? fit : tracks;
  return pool[i % pool.length];
}

async function download(url, dir, name) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Albumverse/1.0 (albumverse.com)' } });
  if (!res.ok) throw new Error(`image ${res.status}`);
  const p = path.join(dir, name);
  await fs.writeFile(p, Buffer.from(await res.arrayBuffer()));
  return p;
}

export async function renderEpisode(script) {
  const tracks = await musicTracks();
  if (!tracks.length) throw new Error('No background music in assets/music/');
  const dir = path.join(os.tmpdir(), `albumverse-weekly-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
  await fs.mkdir(dir, { recursive: true });
  const parts = [], durations = [];
  for (const [i, seg] of script.segments.entries()) {
    const { audio, error } = await synthesizeSpeech(seg.narration);
    if (!audio) throw new Error(`Narration failed for "${seg.chapter}": ${error}`);
    const narrationPath = path.join(dir, `n${i}.mp3`);
    await fs.writeFile(narrationPath, audio);
    const imgs = (await Promise.allSettled(seg.imageUrls.map((u, j) => download(u, dir, `i${i}-${j}.img`))))
      .filter((r) => r.status === 'fulfilled').map((r) => r.value);
    if (!imgs.length) continue; // a segment without pictures is dropped rather than sinking the episode
    const seconds = (await getAudioDurationSeconds(narrationPath)) + PAD;
    const out = path.join(dir, `s${i}.mp4`);
    await renderVideo({
      imagePaths: imgs, title: seg.title, subtitle: seg.subtitle, narrationPath,
      musicPath: pickMusic(tracks, seg.musicStyle, i), durationSeconds: seconds, outPath: out,
      landscape: true, musicVolume: seg.kind === 'memoriam' ? 0.08 : 0.14, // quieter under the tributes
    });
    parts.push({ seg, out });
    durations.push(seconds);
  }
  if (parts.length < 3) throw new Error('Too few segments rendered for an episode');
  const outPath = path.join(dir, 'episode.mp4');
  await concatVideos(parts.map((p) => p.out), outPath);
  const kept = parts.map((p) => p.seg);
  return { dir, outPath, segments: kept, chapters: chapterLines(kept, durations), seconds: durations.reduce((a, b) => a + b, 0) };
}

// Build, render and upload this week's episode. privacy: unlisted by default.
export async function postWeeklyEpisode({ now = new Date(), privacy = process.env.WEEKLY_PRIVACY || 'unlisted', force = false } = {}) {
  const monday = iso(weekStart(now));
  if (!force && hasPostedAboutItem('weekly_episode', monday)) return { skipped: true, reason: `Week of ${monday} already posted` };
  const script = await buildEpisodeScript(now);
  if (!script) return { skipped: true, reason: 'Nothing to cover this week' };
  const r = await renderEpisode(script);
  try {
    const description = episodeDescription({ ...script, segments: r.segments }, r.chapters);
    const { videoId, error } = await uploadShort(await fs.readFile(r.outPath), { title: script.title, description, privacyStatus: privacy });
    if (!videoId) return { skipped: true, reason: `Upload failed: ${error}` };
    recordSocialPost('youtube', iso(now), 'weekly_episode', monday);
    return { videoId, url: `https://youtu.be/${videoId}`, privacy, title: script.title, minutes: Math.round(r.seconds / 6) / 10, chapters: r.chapters };
  } finally {
    await fs.rm(r.dir, { recursive: true, force: true }).catch(() => {});
  }
}

// The Monday schedule lives in server.js, which runs this in its own process (weeklyJob.js).
