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
  let tries = 0;
  for (const a of orderCandidates(rows, deps.links || deathLinks())) {
    if (tries++ >= MAX_CHECKS) break;
    const check = await verify(a);
    if (check.ok) return { artist: a, check };
  }
  return null;
}
