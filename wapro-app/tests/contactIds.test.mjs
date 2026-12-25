import assert from 'node:assert/strict';
import test from 'node:test';
import { getOtherIds } from '../lib/contactIds.ts';

test('the other ID of a person leads to the contact', () => {
  const contacts = [{ id: '1@c.us', duplicateIds: ['2@lid'] }, { id: '3@lid', duplicateIds: ['4@c.us'] }, { id: '5@lid' }, { id: '6@lid', duplicateIds: null }];
  assert.deepEqual([...getOtherIds(contacts)], [['2@lid', '1@c.us'], ['4@c.us', '3@lid']]);
});

test('any other list leads to no contact', () => {
  const contacts = [
    { id: '1@lid', duplicateIds: ['2@lid', '3@lid'] },
    { id: '4@lid', duplicateIds: ['5@lid'] },
    { id: '6@c.us', duplicateIds: ['8@lid'] },
    { id: '7@c.us', duplicateIds: ['8@lid'] },
    { id: '9@c.us', duplicateIds: [] },
  ];
  assert.deepEqual([...getOtherIds(contacts)], []);
});
