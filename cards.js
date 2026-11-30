// Shareable credit cards for musicians: a 1080x1350 image (Instagram's
// portrait size) saying what they've played on, written or produced, plus a
// small SVG badge they can put on their own site. Working musicians rarely
// have a page listing their credits; when they share theirs, the link brings
// visitors and helps the site's search ranking.
//
// The image is drawn with the same ffmpeg + libass setup as the Shorts (no
// extra dependencies), off the main thread, and cached on disk for a week.

import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONTS_DIR = path.join(HERE, 'assets', 'fonts');
const CACHE_DIR = path.join(process.env.DATA_DIR || path.join(HERE, 'data'), 'cards');
const W = 1080, H = 1350, PHOTO = 560;
const WEEK = 7 * 86400000;

const assEsc = (t) => String(t ?? '').replace(/\\/g, '＼').replace(/[{}]/g, '').replace(/\r?\n/g, ' ');

// The card's text, from the person's credit summary (credits.js personSummary).
export function cardLines({ name, summary, hasPhoto }) {
  const n = summary?.nCredits || 0;
  const role = (summary?.topRoles || []).slice(0, 2).join(' · ');
  const acts = (summary?.topActs || []).slice(0, 4);
  return {
    kicker: 'CREDITS ON ALBUMVERSE',
    name: String(name || ''),
    role: role ? role.replace(/^\w/, (c) => c.toUpperCase()) : '',
    stat: n ? `Credited on ${n} record${n === 1 ? '' : 's'}` : 'Full credits',
    acts: acts.length ? `with ${acts.join(' · ')}` : '',
    footer: 'albumverse.com',
    top: hasPhoto ? 780 : 420, // text block starts lower when there's a photo above it
  };
}

export function cardAss(l) {
  const y = l.top;
  const ev = (style, yy, text, extra = '') => `Dialogue: 0,0:00:00.00,0:00:01.00,${style},,0,0,0,,{\\an8\\pos(540,${yy})${extra}}${assEsc(text)}`;
  // One line for the name: long names get a smaller font instead of wrapping into the lines below.
  const nameSize = Math.max(48, Math.min(92, Math.floor(940 / (Math.max(1, l.name.length) * 0.56))));
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: Kicker,Inter,34,&H00FA8BA7,&H00000000,&H00000000,1,1,0,0,8,80,80,0
Style: Name,Inter,92,&H00FFFFFF,&H00000000,&H00000000,1,1,0,0,8,80,80,0
Style: Role,Inter,44,&H00E8DCF9,&H00000000,&H00000000,0,1,0,0,8,80,80,0
Style: Stat,Inter,62,&H0024B6F5,&H00000000,&H00000000,1,1,0,0,8,80,80,0
Style: Acts,Inter,38,&H00D8D0E8,&H00000000,&H00000000,0,1,0,0,8,90,90,0
Style: Footer,Inter,40,&H00FA8BA7,&H00000000,&H00000000,1,1,0,0,8,80,80,0

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${ev('Kicker', 80, l.kicker)}
${ev('Name', y + Math.round((92 - nameSize) / 2), l.name, `\\fs${nameSize}`)}
${l.role ? ev('Role', y + 118, l.role) : ''}
${ev('Stat', y + (l.role ? 196 : 130), l.stat)}
${l.acts ? ev('Acts', y + (l.role ? 290 : 224), l.acts) : ''}
${ev('Footer', H - 100, l.footer)}
`;
}

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args);
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${err.slice(-800)}`))));
  });
}

async function draw({ lines, photoPath, outPath }) {
  const assPath = `${outPath}.ass`;
  await fs.writeFile(assPath, cardAss(lines));
  const esc = (p) => p.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
  try {
    const args = ['-y', '-f', 'lavfi', '-i', `color=c=0x14101f:s=${W}x${H}:d=1`];
    let filter;
    if (photoPath) {
      args.push('-i', photoPath);
      filter = `[1:v]scale=${PHOTO}:${PHOTO}:force_original_aspect_ratio=increase,crop=${PHOTO}:${PHOTO}[p];` +
        `[0:v][p]overlay=(W-w)/2:170,ass=${esc(assPath)}:fontsdir=${esc(FONTS_DIR)}[v]`;
    } else {
      filter = `[0:v]ass=${esc(assPath)}:fontsdir=${esc(FONTS_DIR)}[v]`;
    }
    await run([...args, '-filter_complex', filter, '-map', '[v]', '-frames:v', '1', outPath]);
  } finally {
    await fs.unlink(assPath).catch(() => {});
  }
}

async function download(url, dest) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Albumverse/1.0 (albumverse.com)' } });
  if (!res.ok) throw new Error(`image ${res.status}`);
  await fs.writeFile(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

const inFlight = new Map();
// Returns the card's PNG path, drawing it if it isn't cached (or is over a week old).
export async function personCard(id, { name, summary, imageUrl }) {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const out = path.join(CACHE_DIR, `${id}.png`);
  try {
    const st = await fs.stat(out);
    if (Date.now() - st.mtimeMs < WEEK) return out;
  } catch {}
  if (inFlight.has(id)) return inFlight.get(id);
  const job = (async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'av-card-'));
    try {
      let photoPath = null;
      if (imageUrl) photoPath = await download(imageUrl, path.join(tmp, 'photo')).catch(() => null);
      const lines = cardLines({ name, summary, hasPhoto: !!photoPath });
      const drawn = path.join(tmp, 'card.png');
      try {
        await draw({ lines, photoPath, outPath: drawn });
      } catch (err) {
        if (!photoPath) throw err;
        await draw({ lines: cardLines({ name, summary, hasPhoto: false }), photoPath: null, outPath: drawn }); // a bad photo shouldn't sink the card
      }
      await fs.rename(drawn, out).catch(async () => { await fs.copyFile(drawn, out); });
      return out;
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
      inFlight.delete(id);
    }
  })();
  inFlight.set(id, job);
  return job;
}

// "Credits on Albumverse | 47 records" badge for a musician's own website.
export function badgeSvg(n) {
  const left = 'Credits on Albumverse';
  const right = n ? `${n} record${n === 1 ? '' : 's'}` : 'view';
  const lw = Math.round(left.length * 6.6 + 20), rw = Math.round(right.length * 6.8 + 20);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + rw}" height="24" role="img" aria-label="${left}: ${right}">
  <rect width="${lw}" height="24" rx="4" fill="#14101f"/><rect x="${lw - 4}" width="${rw + 4}" height="24" rx="4" fill="#a78bfa"/>
  <rect x="${lw - 4}" width="8" height="24" fill="#a78bfa"/>
  <g font-family="Inter,Segoe UI,Helvetica,Arial,sans-serif" font-size="12" font-weight="600">
    <text x="10" y="16" fill="#fff">${left}</text><text x="${lw + 10}" y="16" fill="#14101f">${right}</text>
  </g></svg>`;
}
