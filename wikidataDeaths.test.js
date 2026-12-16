import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'av-wd-'));
const { oneDatePerPerson } = await import('./wikidataDeaths.js');

test('two Wikidata death dates for one person: keep one (the later), so the site stops flipping', () => {
  const out = oneDatePerPerson([
    { mbid: 'b', diedDate: '2026-09-29', links: 3, name: 'X' },
    { mbid: 'b', diedDate: '2026-09-30', links: 3, name: 'X' },
    { mbid: 'c', diedDate: '2026-12-10', links: 60, name: 'Don McLean' },
  ]);
  assert.deepEqual(out.map((d) => [d.mbid, d.diedDate]), [['b', '2026-09-30'], ['c', '2026-12-10']]);
});
