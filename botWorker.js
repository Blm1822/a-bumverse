// Finds bot page views on its own thread with a READ-ONLY connection, so the
// 15-minute re-check can never freeze the site (it did on Dec 10 2026: page
// requests hung from the moment it started). server.js applies the ids it
// sends back in small batches.
import { parentPort } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBotRowIds } from './botRules.js';

const dir = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const db = new DatabaseSync(path.join(dir, 'imudb.sqlite'), { readOnly: true });
db.exec('PRAGMA busy_timeout = 5000;');

parentPort.on('message', ({ since, only, backfill = false }) => {
  const t0 = Date.now();
  try {
    parentPort.postMessage({ ids: [...findBotRowIds(db, since, { only })], ms: Date.now() - t0, backfill });
  } catch (err) {
    parentPort.postMessage({ error: err.message, ms: Date.now() - t0, backfill });
  }
});
