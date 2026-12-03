# Background music tracks

Royalty-free **instrumental** `.mp3` files only. Never the artists' own
recordings: YouTube's Content ID would claim or block the video.

**Where to get them:** YouTube Studio → Audio Library (licensed for YouTube,
free, most need no attribution). Pick understated tracks: this sits under a
voiceover.

**Name them by style** so the weekly episode plays music that fits each
album (`weeklyEpisode.js` → `musicStyle`):

| Prefix | Used for |
|---|---|
| `rock-` | rock, punk, indie, alternative, new wave |
| `pop-` | pop, dance pop, europop |
| `blues-` | blues |
| `soul-` | soul, funk, R&B, Motown, disco, gospel |
| `hiphop-` | hip hop, rap |
| `metal-` | metal, nu metal, hardcore |
| `reggae-` | reggae, ska, dub |
| `jazz-` | jazz, swing, bossa nova |
| `country-` | country, bluegrass, Americana |
| `folk-` | folk, singer-songwriter |
| `electronic-` | electronic, house, synth |
| `classical-` | classical |

e.g. `blues-delta-walk.mp3`, `rock-garage-drive.mp3`. Files without a prefix
are the fallback when no style matches (and are what the Shorts use).
