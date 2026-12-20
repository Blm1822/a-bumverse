import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'av-tp-'));
const { nextTribute, orderCandidates, MAX_CHECKS } = await import('./tributePicks.js');

const row = (id, diedDate) => ({ id, name: id, diedDate });

test('the best-known death goes first, even when newer obscure ones were marked since', async () => {
  const rows = [row('session1', '2026-12-18'), row('session2', '2026-12-17'), row('session3', '2026-12-16'),
    row('session4', '2026-12-15'), row('session5', '2026-12-14'), row('session6', '2026-12-13'), row('froboess', '2026-12-07')];
  const links = { froboess: 32, session1: 2 };
  const pick = await nextTribute(() => false, { rows: () => rows, links, verifiedDeath: async () => ({ ok: true }), log: () => {} });
  assert.equal(pick.artist.id, 'froboess', 'was 7th newest: the old 6-newest window never reached her');
});

test('skips posted and unconfirmed people; asks Wikipedia at most MAX_CHECKS times', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => row(`p${i}`, `2026-12-${String(18 - (i % 10)).padStart(2, '0')}`));
  let asked = 0;
  const pick = await nextTribute((id) => id === 'p0', { rows: () => rows, links: {}, verifiedDeath: async () => { asked++; return { ok: false }; }, log: () => {} });
  assert.equal(pick, null);
  assert.equal(asked, MAX_CHECKS);
  assert.deepEqual(orderCandidates([row('a', '2026-12-01'), row('b', '2026-12-05')]).map((r) => r.id), ['b', 'a'], 'newest first among equals');
});
