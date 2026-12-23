import test from 'node:test';
import assert from 'node:assert';
import { claimTribute, releaseTribute } from './youtubeShort.js';

test('a tribute can only be claimed once while it uploads', () => {
  const id = 'test-mbid-not-real-0000';
  assert.strictEqual(claimTribute(id), true);
  assert.strictEqual(claimTribute(id), false);
  releaseTribute(id);
  assert.strictEqual(claimTribute(id), true);
  releaseTribute(id);
});
