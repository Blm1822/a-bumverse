// Faster death-detection for In Memoriam. The MusicBrainz-based recheck (see
// LIFESPAN_RECHECK_DAYS in db.js) works, but MusicBrainz's own crowd-edited
// data can take weeks to record a death after the fact. Wikidata is usually
// updated within hours for anyone notable enough to have a MusicBrainz
// artist page - and its items for musicians almost always carry the
// MusicBrainz artist ID (P434) as an identifier alongside date of death
// (P570), so this queries for exactly that combination and matches straight
// against this app's own mbid column - no fuzzy name matching needed.
//
// Best-effort, same shape as every other optional integration here: no
// network access, an empty result, or a failed request just means nothing
// updates this cycle - never an error that could take down the scheduler.
// Runs independently of MusicBrainz's rate-limited budget entirely (a
// different host, a handful of requests a day), so it needs no coordination
// with the import/backfill chain in server.js.

import { setArtistDeathFromExternalSource, getArtistBioStatus, setArtistBio, getArtistLocal, getAppState, setAppState, hasPostedAboutItem } from './db.js';
import { getArtistBio, looksMusical, verifiedDeath } from './wiki.js';
import { checkAndPostDaily } from './socialPoster.js';
import { checkAndPostShort } from './youtubeShort.js';
import { importNotableDeaths, MIN_WIKI_LANGUAGES, MAX_AGE_DAYS } from './notableDeaths.js';

const SPARQL_ENDPOINT = 'https://query.wikidata.org/sparql';
const USER_AGENT = 'Albumverse/0.3.0 (music database project; contact: none)';
// Generous window - rechecking the same already-recorded death costs nothing
// (setArtistDeathFromExternalSource no-ops once died_date already matches),
// so a wide net just means never missing one to a slow Wikidata edit.
const LOOKBACK_DAYS = 90;
// Hourly: being first matters for tribute Shorts (people search right after
// the news), and it's one small query - about 24 a day.
const CHECK_INTERVAL_MS = 60 * 60 * 1000;

function buildQuery() {
  const cutoff = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString();
  return `SELECT ?mbid ?dod ?links ?name WHERE {
    ?person wdt:P434 ?mbid .
    ?person wdt:P570 ?dod .
    OPTIONAL { ?person wikibase:sitelinks ?links . }
    OPTIONAL { ?person rdfs:label ?name . FILTER(LANG(?name) = "en") }
    FILTER(?dod >= "${cutoff}"^^xsd:dateTime)
  }`;
}

export async function fetchRecentDeaths() {
  const url = `${SPARQL_ENDPOINT}?query=${encodeURIComponent(buildQuery())}&format=json`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/sparql-results+json' },
  });
  if (!res.ok) throw new Error(`Wikidata SPARQL ${res.status}`);
  const data = await res.json();
  return oneDatePerPerson(data.results.bindings.map((b) => ({
    mbid: b.mbid.value,
    diedDate: b.dod.value.slice(0, 10),
    links: b.links ? Number(b.links.value) : 0,
    name: b.name?.value || null,
  })));
}

// Wikidata sometimes holds two death dates for one person (e.g. the 29th and
// the 30th, from different time zones or sources). Using both made the site
// flip between them on every check. Keep one: the later date.
export function oneDatePerPerson(deaths) {
  const best = new Map();
  for (const d of deaths) {
    const cur = best.get(d.mbid);
    if (!cur || d.diedDate > cur.diedDate) best.set(d.mbid, { ...d, links: Math.max(d.links, cur?.links || 0) });
  }
  return [...best.values()];
}

// Bio/image lookups are normally reactive - only triggered by a human
// hitting /api/artist/:mbid (see server.js) - which works fine for anyone
// whose page already gets organic traffic, but plenty of artists only exist
// in this database as a track-credit stub (a session musician, producer, or
// songwriter, never a headline "album artist") and may never get a single
// page view. A freshly-detected death for one of those goes straight into
// the social posters with bio/wiki_image_url still null, which is exactly
// what silently blocked a YouTube post entirely (see buildDailyShort()'s
// image-URL fallthrough) rather than just showing plainer In Memoriam
// entries. Doing the lookup here, proactively, for each newly-marked death -
// before the posters get a chance to run - fixes both at once.
async function fillMissingBio(mbid) {
  const artist = getArtistBioStatus(mbid);
  if (!artist) return;
  const needsLookup = artist.bio === null || (artist.bio && !looksMusical(artist.bio));
  if (!needsLookup) return;
  try {
    const found = await getArtistBio(artist.name, artist.disambiguation);
    setArtistBio(mbid, found || { bio: '', imageUrl: null, wikiUrl: null });
  } catch (err) {
    console.error(`Wikipedia bio lookup failed for newly-detected death ${artist.name}:`, err.message);
  }
}

// Exported so /admin/check-deaths-now (server.js) can trigger this on
// demand instead of waiting up to CHECK_INTERVAL_MS for the next scheduled
// pass - useful right after manually importing an artist whose death is
// already public knowledge but wasn't in the library yet to be checked.
export async function checkForDeaths() {
  try {
    const deaths = await fetchRecentDeaths();
    // How well-known each person is, for ordering tributes (tributePicks.js).
    setAppState('death_wikipedia_languages', JSON.stringify(Object.fromEntries(deaths.filter((d) => d.links).map((d) => [d.mbid, d.links]))));
    // Well-known musicians who aren't on Albumverse yet get added first, so
    // the loop below marks them and they get a page and a tribute too.
    const imported = await importNotableDeaths(deaths).catch((err) => {
      console.error('notable-death import failed:', err.message);
      return [];
    });
    const newlyMarked = [];
    for (const { mbid, diedDate } of deaths) {
      if (setArtistDeathFromExternalSource(mbid, diedDate)) {
        newlyMarked.push({ mbid, diedDate });
        console.log(`Wikidata death check: ${mbid} died ${diedDate}`);
      }
    }
    if (newlyMarked.length) {
      console.log(`Wikidata death check: ${newlyMarked.length} artist(s) newly marked`);
      for (const { mbid } of newlyMarked) await fillMissingBio(mbid);
      // Don't wait for the posters' own hourly timers to happen to tick -
      // a freshly-flagged death is exactly the case worth posting about
      // same-day rather than up to an hour late. Both functions already
      // re-check hasPostedToday/hasPostedAboutItem themselves, so calling
      // them here just means "check right now" - never a duplicate post.
      await checkAndPostDaily().catch((err) => console.error('immediate Bluesky post check failed:', err.message));
      await checkAndPostShort().catch((err) => console.error('immediate YouTube post check failed:', err.message));
    }
    return { checked: deaths.length, imported, newlyMarked, recentFamous: await recentFamousReport(deaths) };
  } catch (err) {
    console.error('Wikidata death check failed:', err.message);
    return { error: err.message };
  }
}

// For /admin/check-deaths-now: every well-known musician who died in the last
// MAX_AGE_DAYS, and where each one stands, so a missed tribute shows why.
async function recentFamousReport(deaths, now = Date.now()) {
  const cutoff = new Date(now - MAX_AGE_DAYS * 864e5).toISOString().slice(0, 10);
  const out = [];
  for (const d of deaths.filter((x) => x.links >= MIN_WIKI_LANGUAGES && x.diedDate >= cutoff).sort((a, b) => b.diedDate.localeCompare(a.diedDate))) {
    const local = getArtistLocal(d.mbid);
    const row = { name: d.name || local?.name || d.mbid, mbid: d.mbid, died: d.diedDate, wikipediaLanguages: d.links };
    if (!local) {
      row.status = 'not on Albumverse';
      row.importAttempt = getAppState(`notable_death_import:${d.mbid}`) || 'never tried';
    } else if (hasPostedAboutItem('in_memoriam_yt', d.mbid)) {
      row.status = 'tribute posted';
    } else {
      row.status = local.diedDate ? 'marked dead on site, no tribute yet' : 'on site but not marked dead';
      row.type = local.type || null;
      if (local.diedDate) {
        const v = await verifiedDeath({ id: d.mbid, name: local.name, disambiguation: local.disambiguation, diedDate: local.diedDate }).catch((e) => ({ ok: false, reason: e.message }));
        row.wikipediaCheck = v.ok ? 'confirmed' : v.reason;
      }
    }
    out.push(row);
  }
  return out;
}

export function startWikidataDeathCheck() {
  checkForDeaths();
  setInterval(checkForDeaths, CHECK_INTERVAL_MS).unref();
}
