import test from 'node:test';
import assert from 'node:assert/strict';
import { cardLines, cardAss, badgeSvg } from './cards.js';

test('cards: lines from the credit summary', () => {
  const l = cardLines({ name: 'Steve Lukather', summary: { nCredits: 47, topRoles: ['session guitarist', 'producer'], topActs: ['Toto', 'Michael Jackson', 'Boz Scaggs', 'Pink Floyd', 'Extra'] }, hasPhoto: true });
  assert.equal(l.stat, 'Credited on 47 records');
  assert.equal(l.role, 'Session guitarist · producer');
  assert.equal(l.acts, 'with Toto · Michael Jackson · Boz Scaggs · Pink Floyd');
  assert.equal(cardLines({ name: 'A', summary: { nCredits: 1, topRoles: [], topActs: [] } }).stat, 'Credited on 1 record');
});

test('cards: text can’t break the caption markup; long names shrink', () => {
  const ass = cardAss(cardLines({ name: 'Bad {\\b1} Name', summary: { nCredits: 2, topRoles: [], topActs: [] } }));
  assert.ok(!ass.includes('{\\b1}'));
  const long = cardAss(cardLines({ name: 'A Very Long Musician Name Indeed Here', summary: { nCredits: 2, topRoles: [], topActs: [] } }));
  const fs = Number(/\\fs(\d+)/.exec(long)[1]);
  assert.ok(fs < 92 && fs >= 48);
});

test('badge: shows the record count', () => {
  assert.match(badgeSvg(47), /47 records/);
  assert.match(badgeSvg(1), /1 record</);
  assert.match(badgeSvg(0), /view/);
});
