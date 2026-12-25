import { expect, it } from 'vitest';
import { type ContactsThen, isSameContact } from '../../../src/services/tagLinks/contactsThen';
import { BEING_SENT } from '../../../src/services/sync/deletedHere';

const at = (version: number, unsent?: string, created = 1): ContactsThen => ({ id: 'x', contacts: { a: { version, created, ...(unsent && { unsent }) } } });

it.each<[string, ContactsThen, ContactsThen, boolean]>([
  ['nothing has changed', at(5), at(5), true],
  ['one edit', at(5), at(6), true],
  ['two edits', at(5), at(7), false],
  // It was ahead of the cloud, whose version does not show what others did.
  ['a lower version', at(5), at(4), false],
  ['deleted and saved again', at(5), at(5, undefined, 2), false],
  ['the same edit still waits', at(5, 'q 0'), at(6, 'q 0'), true],
  ['the edit was sent', at(5, 'q 0'), at(5), false],
  ['another edit waits', at(5, 'q 0'), at(5, 'r 0'), false],
  ['an edit is being sent, which can be another one', at(5, BEING_SENT), at(5, BEING_SENT), false],
])('whether at most one edit was made since: %s', (_, then, now, expected) => {
  expect(isSameContact('a', then, now)).toBe(expected);
});
