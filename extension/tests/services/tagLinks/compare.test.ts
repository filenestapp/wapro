import { describe, expect, it } from 'vitest';
import { compare, isMassRemoval, sameName } from '../../../src/services/tagLinks/compare';

const one = (tagged: boolean, labelled: boolean, member: boolean, chat = true) => {
  const set = (has: boolean) => new Set(has ? ['a'] : []);
  const { members, ...changes } = compare({ tagged: set(tagged), labelled: set(labelled), members: set(member), withChat: set(chat) });
  const todo = Object.entries(changes).filter(([, ids]) => ids.length > 0).map(([change]) => change);
  return [todo.join() || 'nothing', members.has('a')];
};

describe('a tag compared with its label', () => {
  it.each([
    ['both', true, true, true, 'nothing', true],
    ['both, new', true, true, false, 'nothing', true],
    ['tagged here', true, false, false, 'label', false],
    ['taken off in WhatsApp', true, false, true, 'untag', true],
    ['labelled in WhatsApp', false, true, false, 'tag', false],
    ['tag removed here', false, true, true, 'unlabel', true],
    ['removed on both sides', false, false, true, 'nothing', false],
  ] as const)('%s', (_name, tagged, labelled, member, todo, stays) => {
    expect(one(tagged, labelled, member)).toEqual([todo, stays]);
  });

  it('keeps the tag of somebody whose chat was deleted, and labels nobody without a chat', () => {
    expect(one(true, false, true, false)).toEqual(['nothing', false]);
    expect(one(true, false, false, false)).toEqual(['nothing', false]);
  });
});

it.each([
  [5, 6, false, false], [6, 18, false, false], [6, 17, false, true], [3, 3, true, true], [2, 2, true, false], [0, 0, true, false],
])('%i of %i members, label empty: %s, asks: %s', (removed, members, isEmpty, asks) => {
  expect(isMassRemoval(removed, members, isEmpty)).toBe(asks);
});

it('takes names that look the same as the same', () => {
  expect(sameName(' Café', 'Cafe\u0301 ')).toBe(true);
  expect(sameName('VIP', 'vip')).toBe(false);
});
