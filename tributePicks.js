// Which recent death gets the next automatic tribute: the best-known first
// (most Wikipedia languages, from the hourly Wikidata check), newest first
// among equals. Wikipedia is asked to confirm at most MAX_CHECKS people per run.
import { recentDeaths, getAppState } from './db.js';
import { verifiedDeath } from './wiki.js';

export const DEATH_LINKS_KEY = 'death_wikipedia_languages';
export const MAX_CHECKS = 8;

export function orderCandidates(rows, links = {}) {
  return [...rows].sort((a, b) => (links[b.id] || 0) - (links[a.id] || 0) || String(b.diedDate).localeCompare(String(a.diedDate)));
}

export function deathLinks() {
  try { return JSON.parse(getAppState(DEATH_LINKS_KEY) || '{}'); } catch { return {}; }
}

// isPosted(id) -> bool. Returns { artist, check } or null.
export async function nextTribute(isPosted, deps = {}) {
  const rows = (deps.rows || recentDeaths)(14, 80).filter((a) => !isPosted(a.id));
  const verify = deps.verifiedDeath || verifiedDeath;
  const links = deps.links || deathLinks();
  const log = deps.log || console.log;
  const tried = [];
  for (const a of orderCandidates(rows, links)) {
    if (tried.length >= MAX_CHECKS) break;
    const check = await verify(a);
    if (check.ok) return { artist: a, check };
    tried.push(`${a.name} (${links[a.id] || 0} langs): ${check.reason || 'not confirmed'}`);
  }
  // One line per run, so a missed tribute shows why in the logs.
  log(`In Memoriam: no tribute this run - ${rows.length} unposted recent death(s)${tried.length ? `; tried ${tried.join('; ')}` : ''}`);
  return null;
}
