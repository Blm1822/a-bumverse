// Runs the weekly episode in its own process. Building the script reads a lot
// of the database (synchronously, with node:sqlite) and rendering runs ffmpeg
// for minutes; in the web server's process that froze the whole site on
// Nov 29. Here it can take as long as it likes.
//
//   node weeklyJob.js preview [YYYY-MM-DD]
//   node weeklyJob.js post [YYYY-MM-DD] [unlisted|public|private] [force]
// Started by server.js with fork(); the result goes back over IPC (and to
// stdout when run by hand).
import { buildEpisodeScript, postWeeklyEpisode } from './weeklyEpisode.js';

const [mode = 'preview', date, privacy, force] = process.argv.slice(2);
const now = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? new Date(`${date}T15:00:00Z`) : new Date();

async function run() {
  if (mode === 'post') {
    return postWeeklyEpisode({ now, privacy: ['public', 'private', 'unlisted'].includes(privacy) ? privacy : undefined, force: force === 'force' });
  }
  const script = await buildEpisodeScript(now);
  if (!script) return { empty: true };
  const words = script.segments.reduce((a, s) => a + s.narration.split(/\s+/).length, 0);
  return {
    ...script, words, estimatedMinutes: Math.round((words / 150) * 10) / 10,
    narrationCharacters: script.segments.reduce((a, s) => a + s.narration.length, 0),
  };
}

const send = (msg) => (process.send ? new Promise((r) => process.send(msg, r)) : Promise.resolve(console.log(JSON.stringify(msg, null, 2))));
run()
  .then((result) => send({ ok: true, result }))
  .catch((err) => send({ ok: false, error: err.message }))
  .finally(() => process.exit(0));
