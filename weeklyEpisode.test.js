import test from 'node:test';
import assert from 'node:assert/strict';
import { weekStart, weekDays, rankAlbums, pickWeek, chapterLines, albumFallback, personFallback } from './weeklyEpisode.js';
import { buildAssFile } from './video.js';

test('weekly: the week runs Monday to Sunday', () => {
  const m = weekStart(new Date('2026-11-29T20:00:00Z')); // a Sunday
  assert.equal(m.toISOString().slice(0, 10), '2026-11-23');
  const d = weekDays(weekStart(new Date('2026-12-01T10:00:00Z')));
  assert.equal(d[0].date, '2026-11-30');
  assert.equal(d[6].date, '2026-12-06');
  assert.equal(d[0].name, 'Monday');
  assert.equal(d[1].mmdd, '12-01');
});

test('weekly: recognisable albums first (seed list, views, age)', () => {
  const albums = [
    { id: 'a', artist: 'Obscure Band', date: '2019-12-01' },
    { id: 'b', artist: 'Led Zeppelin', date: '1969-12-01' },
    { id: 'c', artist: 'Popular Indie', date: '2012-12-01' },
  ];
  const seeds = new Set(['led zeppelin']);
  assert.deepEqual(rankAlbums(albums, { c: 40 }, seeds, 2026).map((a) => a.id), ['b', 'c', 'a']);
});

test('weekly: one album per day, no artist twice, nothing from this year', () => {
  const byDay = {
    '11-30': [{ id: 'x1', artist: 'Queen', date: '1975-11-30' }, { id: 'x2', artist: 'New Act', date: '2026-11-30' }],
    '12-01': [{ id: 'y1', artist: 'Queen', date: '1980-12-01' }, { id: 'y2', artist: 'Rush', date: '1977-12-01' }],
  };
  const picks = pickWeek(new Date('2026-11-30T00:00:00Z'), { onDay: (mmdd) => byDay[mmdd] || [], viewsOf: () => ({}), seeds: new Set(['queen', 'rush']) });
  assert.deepEqual(picks.map((p) => p.album.id), ['x1', 'y2']);
  assert.equal(picks[0].day.name, 'Monday');
});

test('weekly: chapters start at 0:00 and add up', () => {
  const lines = chapterLines([{ chapter: 'Intro' }, { chapter: 'Monday: A' }, { chapter: 'Outro' }], [20.4, 61.9, 15]);
  assert.deepEqual(lines, ['0:00 Intro', '0:20 Monday: A', '1:22 Outro']);
});

test('weekly: fallback narration uses only the facts given', () => {
  const t = albumFallback({ album: 'Rio', artist: 'Duran Duran', released: 'May 10, 1982', anniversary: '44 years', label: 'EMI',
    credits: { producers: [{ name: 'Colin Thurston', roles: [] }], musicians: [{ name: 'Andy Taylor', roles: ['guitar'] }], writers: [], engineers: [] } }, 'Monday');
  assert.match(t, /Monday marks 44 years since Duran Duran released Rio/);
  assert.match(t, /produced by Colin Thurston, with Andy Taylor on guitar/);
  const p = personFallback({ name: 'Andy Taylor', known_as: 'guitarist', died: '2026-11-23', credits: [{ examples: [{ title: 'Rio', by: 'Duran Duran' }] }] });
  assert.match(p, /We remember Andy Taylor, guitarist, who passed away on November 23, 2026/);
});

test('weekly: widescreen captions', () => {
  const ass = buildAssFile({ title: 'Rio', subtitle: 'Duran Duran', durationSeconds: 10, landscape: true });
  assert.match(ass, /PlayResX: 1920/);
  assert.match(ass, /PlayResY: 1080/);
  assert.match(ass, /Duran Duran/);
});
