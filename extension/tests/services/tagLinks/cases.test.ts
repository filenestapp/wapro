import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { editTags } from '../../../src/pages/Contacts/utils/editContact';
import { setCover } from '../../../src/services/access';
import { setOpenNumber } from '../../../src/services/auth/sessionStore';
import { authService } from '../../../src/services/authService';
import { contactService } from '../../../src/services/contactService';
import { customTagService } from '../../../src/services/customTagService';
import * as syncState from '../../../src/services/syncTimeManager';
import { TagLinks } from '../../../src/services/tagLinks';
import { linkKey } from '../../../src/services/tagLinks/keys';
import whatsappService from '../../../src/services/whatsapp';
import { closeAllDatabases, db, initializeDatabase } from '../../../src/utils/database';
import { invalidateContactCache } from '../../../src/utils/database/contactCache';
import { FakeWhatsApp } from './fakeWhatsApp';

const number = 'me@c.us';
const [a, b, c, lid] = ['a@c.us', 'b@c.us', 'c@c.us', 'a@lid'];
const tag = { id: 't', name: 'VIP', color: '#008800' };
const key = linkKey(number, tag.id);
let wa: FakeWhatsApp;
let links: TagLinks;
const cloud = { isRead: async () => true, read: vi.fn(async () => true) };
const restart = () => {
  links?.stop();
  links = new TagLinks();
  (links as any).cloud = cloud;
  wa.page += 'x';
  invalidateContactCache();
};
const advance = () => vi.setSystemTime(Date.now() + 31_000);
const settle = async () => { await links.run(); advance(); await links.run(); };
const tagged = async (id: string, name = 'VIP') => (await db.contacts.get(id))!.customData.customTags!.includes(name);
const question = () => {
  const view = links.getView().links[tag.id];
  return Boolean(view?.removed.length || view?.untagged.length || view?.twin);
};
const saveLink = (on: boolean) => db.settings.put({ key, value: { on, labelId: '1', name: 'VIP' } } as any);
const setTags = (id: string, tags: string[]) => editTags(contactService, { id }, () => tags);
const person = (id: string, has: boolean) => ({
  id, contactInfo: { id, name: id }, customData: { customTags: has ? ['VIP'] : [] },
  createdAt: new Date(), updatedAt: new Date(), isActive: true, version: 1,
});

beforeAll(async () => { await initializeDatabase('tag-scenarios', { skipDefaults: true }); });
beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-25T00:00:00Z'), toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  await Promise.all([db.contacts.clear(), db.customTags.clear(), db.settings.clear(), db.syncQueue.clear()]);
  await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
  await db.customTags.put({ ...tag, createdAt: new Date(), updatedAt: new Date() } as any);
  setCover(null);
  setOpenNumber(number);
  wa = new FakeWhatsApp();
  wa.chats = new Set([a, b, c]);
  vi.spyOn(whatsappService, 'request').mockImplementation(wa.request);
  vi.spyOn(syncState, 'isCloudSyncEnabled').mockResolvedValue(true);
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  cloud.read.mockReset().mockResolvedValue(true);
  restart();
});
afterEach(() => { links.stop(); vi.restoreAllMocks(); vi.useRealTimers(); setCover(null); });
afterAll(() => closeAllDatabases());

// N normal, P pending, I interrupted, F refused, R restarted.
// Each row specifies ordinary chat, absent, back labelled, back unlabelled and two linked chats.
// Membership uses local and WhatsApp bits, x for an absent chat and ? for a question.
const add = '11 10 10 10 10?';
const remove = '00 01 01 01 01?';
const give = '11 10 10 10 11';
const take = '00 01 01 01 00';
const all = (result: string) => Array(5).fill(result);
const rows: string[][] = [
  [add, '1x', '11', add, add],
  [remove, '0x', remove, '00', remove],
  all('GG GV GV GV GG'), all('00 01 01 01 00'), all('11 00 00 00 11'), all('01'),
  ['11 01 01 01 11', '0x', '11 01 01 01 11', '00', '11 01 01 01 11'],
  ['00 10 10 10 10?', '1x', '11', '10? 10 10 10 10?', '00 10 10 10 10?'],
  all('GG VG GG VG GG'), all('00 10 10 10 00'),
  [add, '1x', '11', add, add],
  [remove, '0x', remove, '00', remove],
  all('GG GV GV GV GG'), all('00 01 01 01 00'), all('11 10 10 10 11'), all('01'),
  [give, '1x', '11', give, give], ['00', '0x', take, '00', '00'],
  ['11', '1x', '11', give, '11'], [take, '0x', take, '00', take],
  all('11 10 10 10 11'), all('00'),
];
const cases = rows.flatMap((row, r) => row.flatMap((results, chat) => [...'NPIFR'].flatMap((phase, col) => {
  const id = r + 1;
  const base = results.split(' ')[col] ?? results;
  const outcomes: Record<string, string> = { main: base };
  if (phase === 'R' && base.endsWith('?') && id <= 2) {
    outcomes.main = id === 1 ? '11' : '00';
    outcomes.alt = base;
  }
  if (id === 7 && base === '11' && 'NR'.includes(phase)) outcomes.alt = '01?';
  if (id === 4 && phase === 'R') Object.assign(outcomes, { id: '01', name: '01', members: '01' });
  if (id === 14 && 'NR'.includes(phase)) outcomes.alt = '01';
  return Object.entries(outcomes).map(([branch, expected]) => ({
    name: `T${String(id).padStart(2, '0')}/${chat + 1}/${phase}${branch === 'main' ? '' : '/' + branch}`,
    row: id, chat: chat + 1, phase, expected, branch,
  }));
})));

it.each(cases.map(item => [item.name, item] as const))('tag sync %s', async (_name, { row, chat, phase, expected, branch }) => {
  const local = row <= 6;
  const incoming = row >= 7 && row <= 10;
  const remote = row >= 11 && row <= 16;
  const answer = row >= 17 && row <= 20;
  const twin = row > 20;
  const operation = local ? row : incoming ? row - 6 : remote ? row - 10 : row % 2 ? 1 : 2;
  const adding = operation === 1;
  const paused = 'PIF'.includes(phase);
  const pair = chat === 5;
  if (pair) {
    wa.chats.add(lid);
    wa.linked = { [a]: lid, [lid]: a };
  }
  const has = answer ? row <= 18 : operation <= 2 ? !adding : chat !== 4;
  const there = answer ? !has : has;
  const memberIds = pair ? [a, lid] : [a];
  await db.contacts.bulkPut([person(a, has), person(b, true), person(c, false)] as any);
  invalidateContactCache();
  if (operation !== 5) {
    wa.add('VIP', [...(there ? memberIds : []), twin ? c : b]);
    if (!twin) await saveLink(true);
  }
  const list = () => wa.lists.get('1')!;
  const membership = (on: boolean) => {
    for (const id of memberIds) on ? list().chats.add(id) : list().chats.delete(id);
  };
  const position = () => {
    if (chat < 2 || pair) return;
    wa.chats.delete(a);
    wa.removedChats[a] = Date.now();
    if (chat !== 2) {
      wa.chats.add(a);
      if (list()) membership(chat === 3);
    }
  };
  const block = () => {
    if (!paused) return;
    if (incoming) {
      if (phase === 'P') cloud.read.mockRejectedValue(new Error('No reply'));
      if (phase === 'F') cloud.read.mockResolvedValue(false);
      if (phase === 'I') cloud.read.mockImplementation(async () => { setCover('CONNECTING'); return true; });
    } else if (phase === 'P') wa.silent = ['CHANGE_LIST', 'RENAME_LIST', 'DELETE_LIST', 'CREATE_LIST'];
    else if (phase === 'F') wa.refusal = 'refused';
    else wa.before = type => {
      if (type !== 'GET_LISTS' && type !== 'GET_LIST_NAME') { setCover('CONNECTING'); throw new Error('Interrupted'); }
    };
  };
  const attempt = async (run: () => Promise<unknown>) => {
    try { await run(); } catch (error) {
      if (!paused) throw error;
      expect(error).toBeInstanceOf(Error);
    }
  };
  const bits = (left: boolean, right: boolean) => Number(left) + String(Number(right));
  let result: string;
  if (operation === 5) {
    position();
    if (phase === 'R') restart();
    if (remote) {
      await saveLink(true);
      if (!paused) wa.add('VIP', [b, ...(has ? memberIds : [])]);
      await links.run();
      await links.setLinked(tag, true);
      expect(wa.writes().filter(r => r.type === 'CREATE_LIST')).toHaveLength(0);
    } else {
      block();
      await attempt(() => links.setLinked(tag, true));
    }
    if (phase === 'R') { restart(); await settle(); }
    expect(await customTagService.get(tag.id)).toBeTruthy();
    result = bits(Boolean((await db.settings.get(key))?.value?.on), wa.lists.size > 0);
  } else if (twin) {
    position();
    await links.run();
    expect(question()).toBe(true);
    if (phase === 'R') { restart(); await links.run(); }
    block();
    await attempt(() => links.setLinked(tag, adding, adding));
    if (phase === 'I') { setCover(null); await links.run(); }
    if (phase === 'R') { restart(); await settle(); }
    expect(Boolean((await db.settings.get(key))?.value?.on)).toBe(adding);
    const carries = chat === 3 || (there && chat !== 4);
    expect(wa.members('1')).toEqual([...(carries ? memberIds : []), ...(adding && !paused ? [b] : []), c].sort());
    expect(await Promise.all([a, b, c].map(id => tagged(id)))).toEqual([has || (adding && carries), true, adding]);
    result = bits(await tagged(c), list().chats.has(b));
  } else {
    if (answer) {
      await db.contacts.update(a, { version: 3 } as any);
      invalidateContactCache();
      await settle();
      expect(question()).toBe(true);
      if (chat >= 2 && chat <= 4) wa.chats.delete(a);
      const side = has ? 'removed' : 'untagged';
      block();
      await attempt(() => adding ? links.undo(tag.id, side) : links.apply(tag.id, side, [a]));
      expect(await tagged(a)).toBe(adding);
      if (phase === 'R') restart();
      position();
      if (phase === 'I') { setCover(null); restart(); }
      await settle();
    } else {
      await links.run();
      if (local && branch !== 'alt') links.start(cloud);
      const returnedBeforeEdit = local && operation <= 2 && phase === 'R' && chat >= 3 && chat <= 4;
      if (returnedBeforeEdit) { position(); vi.setSystemTime(Date.now() + 1); }
      if (row === 7 && branch === 'alt') {
        await setTags(a, ['VIP']);
        await setTags(a, []);
      }
      if (operation <= 2) {
        if (incoming) membership(adding);
        else await setTags(a, adding ? ['VIP'] : []);
      } else if (operation === 3) {
        if (incoming) list().name = 'Gold';
        else if (local) await links.rename(tag, 'Gold');
        else {
          await db.customTags.update(tag.id, { name: 'Gold' });
          for (const id of [a, b]) if (await tagged(id)) await setTags(id, ['Gold']);
        }
      }
      if (!returnedBeforeEdit) position();
      if (operation === 6) {
        if (paused) {
          block();
          await setTags(c, ['VIP']);
          await links.run();
          setCover(null);
        }
        if (local) await links.setLinked(tag, false);
        else await saveLink(false);
        if (phase === 'R') restart();
        await links.run();
      } else if (operation === 4 && !incoming) {
        if (local) {
          block();
          if (phase === 'R') wa.silent = ['DELETE_LIST'];
          await attempt(async () => {
            const result = await links.remove(tag, true);
            if (phase === 'R') expect(result.isLabelLeft).toBe(true);
          });
          if (phase === 'R') {
            expect(wa.writes().map(r => r.type)).toEqual(['DELETE_LIST']);
            wa.silent = [];
            if (branch === 'id') { wa.lists.delete('1'); wa.add('VIP', [b]); }
            if (branch === 'name') list().name = 'Silver';
            if (branch === 'members') list().chats.add(c);
          }
        }
        else {
          await saveLink(false);
          await db.customTags.delete(tag.id);
          for (const id of [a, b]) await setTags(id, []);
          if (!paused && branch !== 'alt') wa.lists.delete('1');
        }
        if (phase === 'R') restart();
        await settle();
      } else {
        if (operation === 4) wa.lists.delete('1');
        if (phase === 'R') restart();
        if (operation === 4 && !paused) {
          await links.run();
          expect((await db.settings.get(key))?.value.on).toBe(true);
        }
        if (incoming && operation === 3 && phase === 'I') {
          const update = contactService.updateCustomData.bind(contactService);
          vi.spyOn(contactService, 'updateCustomData').mockImplementationOnce(async (...args) => {
            await update(...args);
            setCover('CONNECTING');
          });
          await links.run();
          setCover(null);
          expect((await db.settings.get('tagLinkState:rename:t'))?.value).toMatchObject({ from: 'VIP', to: 'Gold' });
          restart();
        } else block();
        await settle();
      }
    }
    if (operation <= 2) {
      const thereNow = memberIds.some(id => list().chats.has(id));
      result = String(Number(await tagged(a))) + (wa.chats.has(a) ? Number(thereNow) : 'x');
      if (pair) {
        const carriers = expected[1] === '0' ? [] : there || incoming ? memberIds : [a];
        expect(wa.members('1')).toEqual([...carriers, b].sort());
      }
    } else if (operation === 3) {
      const name = (await customTagService.get(tag.id))!.name;
      expect(await tagged(b, name)).toBe(true);
      expect(await tagged(b, name === 'Gold' ? 'VIP' : 'Gold')).toBe(false);
      expect(name).toBe(expected[0] === 'G' ? 'Gold' : 'VIP');
      expect(list().name).toBe(expected[1] === 'G' ? 'Gold' : 'VIP');
      expect(await tagged(a, name)).toBe(has);
      expect(await tagged(a, name === 'Gold' ? 'VIP' : 'Gold')).toBe(false);
      result = name[0] + list().name[0];
    } else if (operation === 4 && !incoming) {
      expect(await tagged(b)).toBe(false);
      expect(await customTagService.list()).toEqual([]);
      if (remote) expect(wa.writes()).toEqual([]);
      if (local && phase === 'R' && branch !== 'main') expect(wa.writes()).toHaveLength(1);
      result = bits(!!await customTagService.get(tag.id), wa.lists.size > 0);
    } else {
      expect(await tagged(b)).toBe(true);
      result = bits(Boolean((await db.settings.get(key))?.value?.on), wa.lists.has('1'));
    }
  }
  expect(result + (question() ? '?' : '')).toBe(expected);
});
