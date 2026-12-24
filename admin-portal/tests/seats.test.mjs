// Run with node --test tests/seats.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { daysLeft, seatNumber, seatState, waitParts } from '../src/utils/seats.ts';

test('the number of a seat', () => {
  assert.equal(seatNumber({ externalId: '', phone: '6580001111' }), '');
  assert.equal(seatNumber({ externalId: '6580001111@c.us', phone: '' }), '+6580001111');
  assert.equal(seatNumber({ externalId: '123@lid', phone: '6580002222' }), '6580002222');
  assert.equal(seatNumber({ externalId: '123@lid', phone: '' }), '123@lid');
});

test('the state of a seat', () => {
  const seat = { status: 'active', overLimit: false, externalId: '1@c.us' };
  assert.equal(seatState(seat), 'active');
  assert.equal(seatState({ ...seat, externalId: '' }), 'waiting');
  assert.equal(seatState({ ...seat, externalId: '', overLimit: true }), 'over');
  assert.equal(seatState({ ...seat, status: 'inactive', overLimit: true }), 'inactive');
});

test('days left are rounded up', () => {
  const now = Date.parse('2026-12-24T00:00:00Z');
  assert.equal(daysLeft('2026-12-31T00:00:00Z', now), 7);
  assert.equal(daysLeft('2026-12-25T01:00:00Z', now), 2);
  assert.equal(daysLeft('2026-12-24T00:00:01Z', now), 1);
});

test('a waiting time uses its largest useful unit', () => {
  assert.deepEqual(waitParts(42), { unit: 'seconds', count: 42 });
  assert.deepEqual(waitParts(121), { unit: 'minutes', count: 3 });
  assert.deepEqual(waitParts(82800), { unit: 'hours', count: 23 });
  assert.deepEqual(waitParts(NaN), { unit: 'seconds', count: 60 });
});
