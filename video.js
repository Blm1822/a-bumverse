// Daily YouTube Short renderer. Builds a ~1080x1920 vertical video from a
// still image (cover art / artist photo), title/subtitle text, a TTS
// narration track, and a royalty-free background music bed - never the
// actual copyrighted recording, sidestepping the licensing problem entirely.
//
// Text is burned in via libass (an .ass subtitle file) rather than ffmpeg's
// own drawtext filter - the static ffmpeg binary this app ships (ffmpeg-static,
// a prebuilt johnvansickle.com build, chosen so Railway needs no OS-level
// ffmpeg install) doesn't compile drawtext in, but does include libass.
//
// libass needs an actual font file to draw glyphs, and the node:24-slim
// container this app deploys on has none installed system-wide - captions
// rendered fine locally (where a dev machine has fonts) but came out
// invisible in production. Bundling a font in the repo and pointing the
// `ass` filter's fontsdir at it (rather than relying on system fontconfig)
// keeps this self-contained, the same reasoning as ffmpeg-static itself.

import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { chmodSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// ffmpeg-static's own postinstall script is what normally marks this binary
// executable, but that can get silently skipped or lost depending on how a
// deploy platform's build cache restores node_modules between deploys (seen
// in production as a sudden `spawn .../ffmpeg EACCES` on a redeploy that had
// been working fine before - nothing in this app's own code changed). Rather
// than depend on the platform getting that right, re-assert it ourselves at
// module load, once, before anything ever tries to spawn this binary.
// Best-effort: if this itself fails (e.g. a genuinely read-only filesystem),
// the spawn below will surface the real error anyway.
try {
  chmodSync(ffmpegPath, 0o755);
} catch (err) {
  console.error('Could not chmod ffmpeg-static binary:', err.message);
}

const WIDTH = 1080;
const HEIGHT = 1920;
const LAND_W = 1920; // the weekly long-form episode is widescreen
const LAND_H = 1080;
const FPS = 30;
const FONTS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets', 'fonts');

// ASS text is its own tiny markup language - {\...} override tags and a
// handful of literal characters need escaping so a title with, say, a
// comma or curly brace in it can't corrupt the subtitle event line.
function escapeAss(text) {
  return String(text).replace(/[{}]/g, '').replace(/\n/g, '\\N');
}

function formatAssTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const cs = Math.round((seconds - Math.floor(seconds)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

// One style for the title (larger, higher) and one for the subtitle
// (smaller, just below it) - both anchored bottom-third via \an2 + MarginV
// so they read like a caption card over the zooming cover art.
// Hook: a big line across the top, on screen from the very first frame, so
// the first second says why to keep watching (a name and dates, "45 years
// ago today") before anyone swipes away.
export function buildAssFile({ title, subtitle, hook, durationSeconds, landscape = false }) {
  const end = formatAssTime(durationSeconds);
  if (landscape) {
    // Widescreen (the weekly episode): a lower-third caption, no hook line.
    return `[Script Info]
ScriptType: v4.00+
PlayResX: ${LAND_W}
PlayResY: ${LAND_H}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: Title,Inter,64,&H00FFFFFF,&H00000000,&HB0000000,1,3,3,0,1,90,90,150
Style: Subtitle,Inter,40,&H00E8DCF9,&H00000000,&HB0000000,0,3,2,0,1,90,90,90

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,${end},Title,,0,0,0,,${escapeAss(title)}
${subtitle ? `Dialogue: 0,0:00:00.00,${end},Subtitle,,0,0,0,,${escapeAss(subtitle)}\n` : ''}`;
  }
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${WIDTH}
PlayResY: ${HEIGHT}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: Title,Inter,72,&H00FFFFFF,&H00000000,&HB0000000,1,3,3,0,2,60,60,520
Style: Subtitle,Inter,46,&H00E8DCF9,&H00000000,&HB0000000,0,3,2,0,2,60,60,420
Style: Hook,Inter,100,&H0000D7FF,&H00000000,&H90000000,1,1,6,2,8,60,60,240

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,${end},Title,,0,0,0,,${escapeAss(title)}
Dialogue: 0,0:00:00.00,${end},Subtitle,,0,0,0,,${escapeAss(subtitle)}
${hook ? `Dialogue: 1,0:00:00.00,${end},Hook,,0,0,0,,${escapeAss(hook)}\n` : ''}`;
}

// No ffprobe ships with ffmpeg-static (just the ffmpeg binary itself), but
// ffmpeg prints a "Duration: 00:00:05.23" line to stderr for any input it
// opens - transcoding to /dev/null and scraping that line avoids adding a
// second binary just to measure one file.
export function getAudioDurationSeconds(filePath) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-i', filePath, '-f', 'null', '-']);
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('exit', () => {
      const match = stderr.match(/Duration: (\d+):(\d+):(\d+\.\d+)/);
      if (!match) return reject(new Error(`could not parse duration for ${filePath}`));
      const [, h, m, s] = match;
      resolve(Number(h) * 3600 + Number(m) * 60 + Number(s));
    });
  });
}

// However many images are handed in, each segment needs enough screen time
// for its zoom to read as deliberate rather than a flicker - so a short
// video (or a very long image list) still caps out at a sane number of
// segments instead of cutting every few frames.
const MIN_SEGMENT_SECONDS = 1.5;

/**
 * Renders a vertical video: a slow zoom across one or more images shown in
 * sequence (a single photo, or a career-spanning run of album covers), a
 * burned-in title/subtitle caption, narration mixed over background music,
 * trimmed to `durationSeconds`.
 */
export async function renderVideo({ imagePaths, title, subtitle, hook, narrationPath, musicPath, durationSeconds, outPath, landscape = false, musicVolume = 0.18 }) {
  const W = landscape ? LAND_W : WIDTH;
  const H = landscape ? LAND_H : HEIGHT;
  const images = (Array.isArray(imagePaths) ? imagePaths : [imagePaths])
    .slice(0, Math.max(1, Math.floor(durationSeconds / MIN_SEGMENT_SECONDS)));
  const segmentSeconds = durationSeconds / images.length;

  const assPath = path.join(os.tmpdir(), `albumverse-caption-${Date.now()}-${Math.random().toString(36).slice(2)}.ass`);
  await fs.writeFile(assPath, buildAssFile({ title, subtitle, hook, durationSeconds, landscape }));

  try {
    await new Promise((resolve, reject) => {
      // libass's own filter needs its input paths escaped for filtergraph
      // syntax - colons (drive letters on Windows, but also just risky in
      // general) and backslashes are the two characters that matter here.
      const escapeFilterPath = (p) => p.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
      const assFilterPath = escapeFilterPath(assPath);
      const fontsDirFilterPath = escapeFilterPath(FONTS_DIR);

      const segFrames = Math.max(1, Math.round(segmentSeconds * FPS));
      // Each image is its own zoom-and-crop segment, stitched back into one
      // stream before the caption gets burned in on top of all of it. No -t
      // on the per-image inputs below (each is an open-ended `-loop 1`) -
      // giving each one a fixed duration instead fed zoompan far more raw
      // frames than intended (the image-loop demuxer's own default framerate
      // multiplied against zoompan's per-frame `d`), bloating a single
      // segment well past the whole video's length before concat ever
      // reached the next one. An explicit trim right after zoompan is a
      // second, harder guarantee that each segment is exactly segFrames
      // long regardless - setpts then resets timestamps so concat sees
      // every segment starting at 0.
      const segmentFilters = images
        .map((_, i) =>
          (landscape
            // Square covers on a widescreen frame: a blurred, darkened copy fills the background, the cover sits sharp in the middle.
            ? `[${i}:v]setsar=1,split[bg${i}][fg${i}];[bg${i}]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=30:4,eq=brightness=-0.25[bgb${i}];` +
              `[fg${i}]scale=-2:${Math.round(H * 0.78)},setsar=1[fgs${i}];[bgb${i}][fgs${i}]overlay=(W-w)/2:(H-h)/2-40,scale=${W * 2}:${H * 2},`
            : `[${i}:v]setsar=1,scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},`) +
          `zoompan=z='min(zoom+0.0004,1.12)':d=${segFrames}:s=${W}x${H}:fps=${FPS},trim=end_frame=${segFrames},setpts=PTS-STARTPTS,setsar=1[v${i}]`
        )
        .join(';');
      const concatInputs = images.map((_, i) => `[v${i}]`).join('');
      const narrationIdx = images.length;
      const musicIdx = images.length + 1;

      const filterComplex = [
        segmentFilters,
        `${concatInputs}concat=n=${images.length}:v=1:a=0[vraw]`,
        `[vraw]ass=${assFilterPath}:fontsdir=${fontsDirFilterPath}[v]`,
        `[${musicIdx}:a]volume=${musicVolume}[music]`,
        // duration=longest (not first): narration is always shorter than
        // durationSeconds by design (END_PADDING_SECONDS in youtubeShort.js),
        // so `first` cut the whole video off the instant narration ended -
        // combined with -shortest below, that silently ate the intended
        // breathing room on every real render. The music loops indefinitely
        // (-stream_loop -1 above), so it's always the actual longest input;
        // the final -t durationSeconds is what actually bounds the output.
        `[${narrationIdx}:a][music]amix=inputs=2:duration=longest:dropout_transition=2[a]`,
      ].join(';');

      const imageInputArgs = images.flatMap((p) => ['-loop', '1', '-i', p]);

      const args = [
        '-y',
        ...imageInputArgs,
        '-i', narrationPath,
        '-stream_loop', '-1', '-i', musicPath,
        '-filter_complex', filterComplex,
        '-map', '[v]', '-map', '[a]',
        '-t', String(durationSeconds),
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k',
        '-shortest',
        outPath,
      ];

      const child = spawn(ffmpegPath, args);
      let stderr = '';
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code === 0) resolve(outPath);
        else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-2000)}`));
      });
    });
  } finally {
    await fs.unlink(assPath).catch(() => {});
  }

  return outPath;
}

// Joins widescreen segments rendered by renderVideo into one file. They
// share codecs and settings, so the streams are copied, not re-encoded.
export async function concatVideos(paths, outPath) {
  const listPath = `${outPath}.txt`;
  await fs.writeFile(listPath, paths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(ffmpegPath, ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', outPath]);
      let stderr = '';
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', reject);
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg concat exited ${code}: ${stderr.slice(-1500)}`))));
    });
  } finally {
    await fs.unlink(listPath).catch(() => {});
  }
  return outPath;
}
