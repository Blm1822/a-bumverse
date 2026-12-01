// Narration writer for the weekly long-form episode. Claude turns a small
// set of verified facts into a spoken paragraph; it's told to use only those
// facts, so nothing is made up. Without ANTHROPIC_API_KEY (or if the call
// fails) a plain template built from the same facts is used instead.

const API = 'https://api.anthropic.com/v1/messages';

const SYSTEM = `You write narration for "This Week in Music History", a YouTube show from Albumverse, a music credits site.
Rules:
- Use ONLY the facts provided. Never add dates, chart positions, sales, awards, quotes or stories that aren't in the facts.
- Never quote song lyrics.
- Write for the ear: short sentences, warm and curious, no lists, no emojis, no stage directions.
- Mention one or two of the people credited (producer, players, writers) when the facts include them; credits are the show's angle.
- Stay within the word count you're given. Output the narration text only.`;

export async function writeNarration({ kind, facts, words = 120, fallback }) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { text: fallback, by: 'template' };
  const brief = kind === 'memoriam'
    ? `Write a respectful tribute segment of about ${words} words. Calm and warm, celebrate the work. Do not speculate about the cause of death.`
    : kind === 'intro'
      ? `Write a lively show opening of about ${words} words that teases this week's stories and ends by saying let's get into it.`
      : `Write a segment of about ${words} words about this album's anniversary this week. Open with the anniversary, then what makes the record and the people on it worth knowing.`;
  // Two tries (a busy API or a blip shouldn't drop a segment to the template).
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
          max_tokens: 1000,
          system: SYSTEM,
          messages: [{ role: 'user', content: `${brief}\n\nFacts:\n${JSON.stringify(facts, null, 2)}` }],
        }),
      });
      if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      const text = wholeSentences((data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim());
      if (text) return { text, by: 'claude' };
    } catch (err) {
      console.error(`narration writer failed (try ${attempt}):`, err.message);
      if (attempt === 1) await new Promise((r) => setTimeout(r, 3000));
    }
  }
  return { text: fallback, by: 'template' };
}

// A reply cut off mid-sentence ("Today, one of those names belongs") must
// never be read out: keep only up to the last finished sentence.
export function wholeSentences(text) {
  const t = String(text || '').trim();
  if (!t || /[.!?…]["”’)]?$/.test(t)) return t;
  const cut = Math.max(t.lastIndexOf('. '), t.lastIndexOf('! '), t.lastIndexOf('? '), t.lastIndexOf('.\n'));
  return cut > t.length / 2 ? t.slice(0, cut + 1).trim() : '';
}
