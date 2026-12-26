import { act, renderHook } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteList } from '../../../content/services/whatsappLists';
import { useBatchOperations } from '../../../src/pages/Contacts/hooks/useBatchOperations';
import { useCustomTags } from '../../../src/pages/Contacts/hooks/useCustomTags';
import { editTags } from '../../../src/pages/Contacts/utils/editContact';
import { setCover } from '../../../src/services/access';
import { setOpenNumber } from '../../../src/services/auth/sessionStore';
import { authService } from '../../../src/services/authService';
import { ChatCompanionService } from '../../../src/services/chatCompanion';
import { contactService } from '../../../src/services/contactService';
import { currentAccount } from '../../../src/services/currentAccount';
import { customTagService } from '../../../src/services/customTagService';
import { settingService } from '../../../src/services/settingService';
import { noteInCloud } from '../../../src/services/sync/cloudDeletedContacts';
import * as syncState from '../../../src/services/syncTimeManager';
import { TagLinks, tagLinks } from '../../../src/services/tagLinks';
import { TAG_LINKS_EVENT } from '../../../src/services/tagLinks/keys';
import whatsappService from '../../../src/services/whatsapp';
import { closeAllDatabases, db, dbUtils, getCurrentDatabase, initializeDatabase, switchUserDatabase } from '../../../src/utils/database';
import { invalidateContactCache } from '../../../src/utils/database/contactCache';
import { FakeWhatsApp } from './fakeWhatsApp';

const number = '6580000000@c.us';
const people = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map(name => `${name}@c.us`);
const [a, b, c] = people;
let whatsapp: FakeWhatsApp;
let links: TagLinks;
let isSignedIn: boolean;
let cloud: { isRead: () => Promise<boolean>; read: ReturnType<typeof vi.fn> };

const person = (id: string, customTags: string[] = [], contactInfo: any = {}) =>
  db.contacts.put({ id, contactInfo: { id, name: id, ...contactInfo }, customData: { customTags }, createdAt: new Date(), updatedAt: new Date(), isActive: true, version: 1 } as any);
const tagged = async (tag: string) => (await contactService.list()).filter(contact => contact.customData?.customTags?.includes(tag)).map(({ id }) => id).sort();
const tagOf = async (name: string) => (await customTagService.getByName(name))!;
const change = async (id: string, edit: (tags: string[]) => string[]) => { await editTags(contactService, { id }, edit); };
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** Long enough for everything that has to be seen twice. */
const settle = async () => { await links.run(); later(31_000); await links.run(); };
const event = (type: string, chatId: string, labelId: string) => (links as any).onLabelEvent({ payload: { type, chatId, labelIds: [labelId] } });
const linkOf = async (id: string) => (await db.settings.get(`tagLink:${number}:${id}`))?.value;

/** A tag that is linked, with these people on both sides. */
const linked = async (ids: string[], name = 'VIP') => {
  const label = whatsapp.add(name, ids);
  await links.run();
  expect(await tagged(name)).toEqual([...ids].sort());
  return { label, tag: await tagOf(name) };
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T00:00:00Z') });
  await initializeDatabase('tag-links', { skipDefaults: true });
  await Promise.all([db.contacts.clear(), db.settings.clear(), db.customTags.clear(), db.syncQueue.clear()]);
  await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
  invalidateContactCache();
  setOpenNumber(number);
  setCover(null);
  whatsapp = new FakeWhatsApp();
  people.forEach(id => whatsapp.chats.add(id));
  vi.spyOn(whatsappService, 'request').mockImplementation(whatsapp.request);
  vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => isSignedIn);
  isSignedIn = true;
  cloud = { isRead: async () => true, read: vi.fn(async () => true) };
  links = new TagLinks();
  (links as any).cloud = cloud;
  for (const id of people) await person(id);
  invalidateContactCache();
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); links.stop(); });
afterAll(() => closeAllDatabases());

describe('the first comparison', () => {
  it('makes a linked tag for each label, and links tags of the same name with the same people', async () => {
    await customTagService.create({ name: 'VIP' });
    await customTagService.create({ name: 'Only here' });
    await person(a, ['VIP', 'Only here']);
    await person('nochat@c.us', ['VIP']);
    invalidateContactCache();
    const vip = whatsapp.add('VIP', [a]);
    whatsapp.add('Lead', [c]);
    await links.run();
    expect(await linkOf((await tagOf('VIP')).id!)).toEqual({ on: true, labelId: vip, name: 'VIP' });
    expect(await tagged('VIP')).toEqual([a, 'nochat@c.us']);
    expect(await tagged('Lead')).toEqual([c]);
    expect([...whatsapp.lists.values()].map(({ name }) => name)).toEqual(['VIP', 'Lead']);
    expect((await customTagService.list()).map(({ name }) => name).sort()).toEqual(['Lead', 'Only here', 'VIP']);
    expect((await tagOf('Lead')).id).toMatch(new RegExp(`^wa-label-${number}-2-\\w+$`));
  });

  it('then finds nothing more to do', async () => {
    await linked([a, b]);
    whatsapp.requests = [];
    cloud.read.mockClear();
    const heard = vi.fn();
    window.addEventListener(TAG_LINKS_EVENT, heard);
    await links.run();
    window.removeEventListener(TAG_LINKS_EVENT, heard);
    expect(whatsapp.writes()).toEqual([]);
    expect(cloud.read).not.toHaveBeenCalled();
    expect(heard).not.toHaveBeenCalled();
  });

  it('waits until the cloud was read, and makes no tag that may be there already', async () => {
    whatsapp.add('VIP', [a]);
    cloud.isRead = async () => false;
    await links.run();
    expect(whatsapp.requests).toEqual([]);
    cloud.isRead = async () => true;
    cloud.read.mockResolvedValueOnce(false);
    await links.run();
    expect(await customTagService.list()).toEqual([]);
    // Another device has made it, and the second reading brings it.
    cloud.read.mockImplementationOnce(async () => {
      await db.customTags.put({ id: 'other', name: 'VIP', color: '#000000', createdAt: new Date(), updatedAt: new Date() } as any);
      return true;
    });
    await links.run();
    expect((await customTagService.list()).map(({ id }) => id)).toEqual(['other']);
    expect(await linkOf('other')).toEqual({ on: true, labelId: '1', name: 'VIP' });
  });

  it('does nothing while the panel is covered, for a person who may not edit contacts, or before WhatsApp has loaded', async () => {
    whatsapp.add('VIP', [a]);
    setCover('CONNECTING');
    await links.run();
    setCover(null);
    const state = authService.getState();
    const spy = vi.spyOn(authService, 'getState').mockReturnValue({ ...state, lastPermissions: { pages: {}, operations: { 'contacts:update': false } } } as any);
    await links.run();
    expect(whatsapp.requests).toEqual([]);
    spy.mockRestore();
    whatsapp.isLoaded = false;
    await links.run();
    expect(await customTagService.list()).toEqual([]);
  });
});

describe('afterwards', () => {
  it('brings changes on either side to the other', async () => {
    const { label } = await linked([a, b]);
    links.start(cloud);
    await change(c, tags => [...tags, 'VIP']);
    await change(a, () => []);
    whatsapp.lists.get(label)!.chats.add(people[3]);
    await links.run();
    expect(whatsapp.members(label)).toEqual([b, c, people[3]]);
    expect(await tagged('VIP')).toEqual([b, c, people[3]]);
  });

  it('requires two readings thirty seconds apart even after a removal event', async () => {
    const { label } = await linked([a, b, c]);
    whatsapp.lists.get(label)!.chats.delete(a);
    await links.run();
    later(5000);
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b, c]);
    later(30_000);
    await links.run();
    expect(await tagged('VIP')).toEqual([b, c]);
    whatsapp.lists.get(label)!.chats.delete(b);
    event('remove', b, label);
    await links.run();
    expect(await tagged('VIP')).toEqual([b, c]);
    later(10_000);
    await links.run();
    expect(await tagged('VIP')).toEqual([b, c]);
    later(19_999);
    await links.run();
    expect(await tagged('VIP')).toEqual([b, c]);
    later(1);
    await links.run();
    expect(await tagged('VIP')).toEqual([c]);
  });

  it('does not take a removal for certain that was undone at once', async () => {
    const { label } = await linked([a, b]);
    event('remove', a, label);
    event('add', a, label);
    whatsapp.lists.get(label)!.chats.delete(a); // still loading
    await links.run();
    later(11_000);
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b]);
  });

  it('forgets a missing label that came back in between', async () => {
    const { label } = await linked([a, b]);
    whatsapp.lists.get(label)!.chats.delete(a);
    await links.run();
    whatsapp.lists.get(label)!.chats.add(a);
    later(20_000);
    await links.run();
    whatsapp.lists.get(label)!.chats.delete(a);
    later(20_000);
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b]);
  });

  it('asks before many people lose the tag', async () => {
    const { label, tag } = await linked(people);
    whatsapp.lists.get(label)!.chats = new Set([a]);
    await settle();
    expect(await tagged('VIP')).toEqual(people);
    expect(links.getView().links[tag.id!].removed).toEqual(people.slice(1));
    await links.undo(tag.id!, 'removed');
    expect(whatsapp.members(label)).toEqual(people);
    expect(links.getView().links[tag.id!].removed).toEqual([]);
    whatsapp.lists.get(label)!.chats = new Set([a]);
    await links.run();
    await links.apply(tag.id!, 'removed', people.slice(1));
    expect(await tagged('VIP')).toEqual([a]);
    // The answer was only for that time.
    later(11 * 60_000);
    whatsapp.lists.get(label)!.chats = new Set(people);
    await links.run();
    whatsapp.lists.get(label)!.chats = new Set();
    await settle();
    expect(await tagged('VIP')).toEqual(people);
  });

  it('keeps the tag of a deleted chat, and restores the label after confirmation', async () => {
    const { tag, label } = await linked([a, b]);
    whatsapp.chats.delete(a);
    whatsapp.lists.get(label)!.chats.delete(a);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(links.getView().links[tag.id!].removed).toEqual([]);
    whatsapp.chats.add(a);
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
    await links.undo(tag.id!, 'removed');
    expect(whatsapp.members(label)).toEqual([a, b]);
  });

  it('never brings back a contact that was deleted here', async () => {
    const { label } = await linked([a, b]);
    await contactService.delete(a);
    await settle();
    expect(await contactService.get(a)).toBeNull();
    expect(whatsapp.members(label)).toEqual([a, b]);
  });

  it.each([['is not stored', false], ['is stored', true]])('only the chat with the same ID belongs to a contact, and the other one %s', async (_what, isStored) => {
    const other = 'z@lid';
    whatsapp.chats.add(other);
    await person(a, [], { duplicateIds: [other] });
    if (isStored) await person(other);
    invalidateContactCache();
    const label = whatsapp.add('VIP', [other]);
    await settle();
    expect(await tagged('VIP')).toEqual(isStored ? [other] : []);
    await change(a, () => ['VIP']);
    await settle();
    expect(whatsapp.members(label)).toEqual([a, other]);
    await change(a, () => []);
    await settle();
    expect(whatsapp.members(label)).toEqual([other]);
    expect(await tagged('VIP')).toEqual(isStored ? [other] : []);
  });

  it('leaves chats and contacts alone that do not match', async () => {
    await person('x@c.us', ['VIP'], { duplicateIds: ['x@lid', b] });
    invalidateContactCache();
    whatsapp.chats.add('x@lid');
    const { label } = await linked([a], 'Lead');
    const vip = await tagOf('Lead');
    whatsapp.lists.get(label)!.chats.add('x@lid');
    await change('x@c.us', tags => [...tags, 'Lead']);
    await settle();
    expect(await tagged('Lead')).toEqual([a, 'x@c.us']);
    expect(whatsapp.members(label)).toEqual([a, 'x@lid']);
    await change('x@c.us', () => []);
    await settle();
    expect(whatsapp.members(label)).toEqual([a, 'x@lid']);
    expect(links.getView().links[vip.id!]).toMatchObject({ removed: [], untagged: [] });
  });

  it('does not take a change for done that WhatsApp did not make', async () => {
    const { label } = await linked([a, b]);
    whatsapp.isDeaf = true;
    await change(c, tags => [...tags, 'VIP']);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b, c]);
    whatsapp.isDeaf = false;
    await links.run();
    expect(whatsapp.members(label)).toEqual([a, b, c]);
  });

  it('shows that WhatsApp refuses, and tries again', async () => {
    const { label, tag } = await linked([a]);
    whatsapp.refusal = 'list_editing_not_available';
    await change(b, tags => [...tags, 'VIP']);
    await links.run();
    expect(links.getView().links[tag.id!].isRefused).toBe(true);
    whatsapp.refusal = null;
    await links.run();
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!].isRefused).toBe(false);
  });

  const repeatRemoval = (tagId: string, labelId: string) => {
    const active = new Map([['VIP', { tagId, labelId }]]);
    (links as any).onEdit({ detail: { id: b, before: ['VIP'], after: [], links: active } });
  };

  it('stops when the same thing is changed back again and again', async () => {
    const { label, tag } = await linked([a]);
    links.start(cloud);
    for (let round = 0; round < 8; round++) {
      await change(b, tags => [...new Set([...tags, 'VIP'])]);
      await links.run();
      await change(b, () => []);
      await links.run();
    }
    expect(whatsapp.writes().filter(({ payload }) => [...payload.add, ...payload.remove].includes(b))).toHaveLength(3);
    repeatRemoval(tag.id!, label);
    // The panel goes on comparing meanwhile.
    for (let minutes = 0; minutes < 12; minutes += 2) { later(2 * 60_000); await links.run(); }
    expect(whatsapp.members(label)).toEqual([a]);
  });

  it('goes on after the usual time when the clock was set back', async () => {
    const { label, tag } = await linked([a]);
    links.start(cloud);
    for (let round = 0; round < 4; round++) {
      await change(b, tags => [...new Set([...tags, 'VIP'])]);
      await links.run();
      await change(b, () => []);
      await links.run();
    }
    expect(whatsapp.members(label)).toEqual([a, b]);
    later(-3 * 60 * 60_000);
    // Still in the same 10 minutes.
    repeatRemoval(tag.id!, label);
    await links.run();
    expect(whatsapp.members(label)).toEqual([a, b]);
    for (let minutes = 0; minutes < 12; minutes += 2) {
      later(2 * 60_000);
      repeatRemoval(tag.id!, label);
      await links.run();
    }
    expect(whatsapp.members(label)).toEqual([a]);
  });

  it('changes many chats in parts', async () => {
    const { label } = await linked([a]);
    const many = Array.from({ length: 120 }, (_, index) => `m${index}@c.us`);
    for (const id of many) { whatsapp.chats.add(id); await person(id, ['VIP']); }
    invalidateContactCache();
    await links.run();
    expect(whatsapp.members(label)).toHaveLength(121);
    expect(whatsapp.writes().map(({ payload }) => payload.add.length)).toEqual([50, 50, 20]);
  });
});

describe('names', () => {
  it('follow on both sides', async () => {
    const { label, tag } = await linked([a, b]);
    await links.rename(tag, 'Gold');
    await links.run();
    expect(whatsapp.lists.get(label)!.name).toBe('Gold');
    expect(await tagged('Gold')).toEqual([a, b]);
    whatsapp.lists.get(label)!.name = 'Silver';
    await links.run();
    expect(await tagged('Silver')).toEqual([a, b]);
    expect((await customTagService.list()).map(({ name }) => name)).toEqual(['Silver']);
    expect(whatsapp.members(label)).toEqual([a, b]);
  });

  it('are ours when both were changed', async () => {
    const { label, tag } = await linked([a]);
    whatsapp.lists.get(label)!.name = 'Theirs';
    await links.rename(tag, 'Ours');
    await links.run();
    expect(whatsapp.lists.get(label)!.name).toBe('Ours');
  });

  it('never join two tags', async () => {
    const { label, tag } = await linked([a]);
    await customTagService.create({ name: 'Taken' });
    await expect(links.rename(tag, ' Taken')).rejects.toMatchObject({ problem: 'nameTaken' });
    whatsapp.lists.get(label)!.name = 'Taken';
    await links.run();
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(await tagged('Taken')).toEqual([]);
    expect(await linkOf(tag.id!)).toMatchObject({ on: false });
  });

  it('take no label away while a rename from another device has only half arrived', async () => {
    const { label, tag } = await linked([a, b]);
    // The contacts have the new name, the list of tags has not.
    await change(a, () => ['Gold']);
    await change(b, () => ['Gold']);
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
    await db.customTags.update(tag.id!, { name: 'Gold' });
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(whatsapp.lists.get(label)!.name).toBe('Gold');
    expect(await tagged('Gold')).toEqual([a, b]);
  });
});

describe('a fresh comparison when the link is enabled again', () => {
  const scenarios = [1, 2].flatMap(count => [true, false].flatMap(adding =>
    [false, true].map(restart => ({ count, adding, restart }))));

  it.each(scenarios)('asks before joining after editing while off, contacts $count, adding $adding, restart $restart', async ({ count, adding, restart }) => {
    const ids = people.slice(0, count);
    const { tag, label } = await linked(adding ? [] : ids);
    links.start(cloud);
    await links.setLinked(tag, false);
    for (const id of ids) await change(id, () => adding ? ['VIP'] : []);
    later(5000);
    if (restart) { links.stop(); await reopen(0); }
    await links.setLinked(tag, true);
    await settle();
    expect(whatsapp.writes()).toEqual([]);
    expect(whatsapp.members(label)).toEqual(adding ? [] : ids);
    expect(await tagged('VIP')).toEqual(adding ? ids : []);
    expect(links.getView().links[tag.id!].twin).toMatchObject({ here: adding ? count : 0, there: adding ? 0 : count });
    await links.setLinked(tag, true, true);
    await settle();
    expect(await tagged('VIP')).toEqual(ids);
    expect(whatsapp.members(label)).toEqual(ids);
  });

  it.each([true, false])('applies edits on the current link immediately, adding %s', async adding => {
    const { tag, label } = await linked(adding ? [] : [a]);
    await links.setLinked(tag, false);
    await links.setLinked(tag, true);
    links.start(cloud);
    await change(a, () => adding ? ['VIP'] : []);
    await links.run();
    expect(whatsapp.members(label)).toEqual(adding ? [a] : []);
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  });

  it.each([true, false])('asks after a remote switch replaces an unfinished activation, adding %s', async adding => {
    const ids = [a, b];
    const { tag, label } = await linked(adding ? [] : ids);
    await links.setLinked(tag, false);
    let reads = 0;
    whatsapp.before = type => {
      if (type === 'GET_LISTS' && ++reads === 3) throw new Error('No reply');
    };
    await links.setLinked(tag, true);
    expect(reads).toBe(3);
    whatsapp.before = () => {};
    const key = `tagLink:${number}:${tag.id}`;
    const link = await linkOf(tag.id!);
    await db.settings.update(key, { value: { ...link, on: false } });
    if (adding) await links.run();
    links.start(cloud);
    for (const id of ids) await change(id, () => adding ? ['VIP'] : []);
    await db.settings.update(key, { value: { ...link, mark: 'next' } });
    await settle();
    expect(whatsapp.writes()).toEqual([]);
    expect(await tagged('VIP')).toEqual(adding ? ids : []);
    expect(whatsapp.members(label)).toEqual(adding ? [] : ids);
    expect(links.getView().links[tag.id!][adding ? 'removed' : 'untagged']).toEqual(ids);
  });

  it.each(scenarios)('leaves both lists alone after a remote switch cycle, contacts $count, adding $adding, restart $restart', async ({ count, adding, restart }) => {
    vi.spyOn(syncState, 'isCloudSyncEnabled').mockResolvedValue(true);
    const ids = people.slice(0, count);
    const { tag, label } = await linked(adding ? [] : ids);
    const key = `tagLink:${number}:${tag.id}`;
    const link = await linkOf(tag.id!);
    links.start(cloud);
    for (const id of ids) await change(id, () => adding ? ['VIP'] : []);
    expect(await db.settings.where('key').startsWith('tagLinkState:edit:').count()).toBe(count);
    await db.settings.update(key, { value: { ...link, on: false } });
    await db.settings.update(key, { value: { ...link, mark: 'enabled-again' } });
    if (restart) { links.stop(); await reopen(0); }
    await settle();
    expect(whatsapp.writes()).toEqual([]);
    expect(whatsapp.members(label)).toEqual(adding ? [] : ids);
    expect(await tagged('VIP')).toEqual(adding ? ids : []);
    expect(links.getView().links[tag.id!][adding ? 'removed' : 'untagged']).toEqual(ids);
    expect(await db.settings.where('key').startsWith('tagLinkState:edit:').count()).toBe(0);
  });
});

describe('the switch', () => {
  it('makes a label, and later leaves it as it is', async () => {
    const tag = await customTagService.create({ name: 'VIP' });
    await person(a, ['VIP']);
    invalidateContactCache();
    await links.setLinked(tag, true);
    expect(whatsapp.members('1')).toEqual([a]);
    expect(links.getView().links[tag.id!].on).toBe(true);
    await links.setLinked(tag, false);
    await change(b, tags => [...tags, 'VIP']);
    await settle();
    expect(whatsapp.members('1')).toEqual([a]);
    // Neither linked again by its name nor made into another tag, also under another name.
    await links.rename(tag, 'Gold');
    await settle();
    expect((await customTagService.list()).map(({ name }) => name)).toEqual(['Gold']);
    expect(await linkOf(tag.id!)).toEqual({ on: false, labelId: '1', name: 'VIP' });
    await links.setLinked({ ...tag, name: 'Gold' }, true);
    expect(links.getView().links[tag.id!]).toMatchObject({ on: false, twin: { here: 2, there: 1, both: 1, unknown: 0 } });
    await links.run();
    expect(links.getView().links[tag.id!].twin).toBeDefined();
    expect(whatsapp.members('1')).toEqual([a]);
    await links.setLinked({ ...tag, name: 'Gold' }, true, true);
    expect(whatsapp.lists.size).toBe(1);
    expect(whatsapp.members('1')).toEqual([a, b]);
  });

  it.each([
    ['notReady', () => { whatsapp.isLoaded = false; }],
    ['notEditable', () => { whatsapp.isEditable = false; }],
    ['refused', () => { whatsapp.refusal = 'list_create_failed'; }],
    ['full', () => { for (let i = 0; i < 20; i++) whatsapp.add(`Label ${i}`); whatsapp.refusal = 'list_create_failed'; }],
  ])('says why it does not work: %s', async (problem, prepare) => {
    const tag = await customTagService.create({ name: 'VIP' });
    prepare();
    await expect(links.setLinked(tag, true)).rejects.toMatchObject({ problem });
    expect(await linkOf(tag.id!)).toBeUndefined();
  });

  it('goes off when the label is deleted in WhatsApp, and the tag stays', async () => {
    const { label, tag } = await linked([a, b]);
    whatsapp.lists.delete(label);
    await links.run();
    expect(await linkOf(tag.id!)).toMatchObject({ on: true });
    whatsapp.hasLabels = false; // WhatsApp has not loaded them
    later(60_000);
    await links.run();
    expect(await linkOf(tag.id!)).toMatchObject({ on: true });
    whatsapp.hasLabels = true;
    await settle();
    expect(await linkOf(tag.id!)).toEqual({ on: false });
    expect(await tagged('VIP')).toEqual([a, b]);
  });

  it('stays off when a label of the same name is made again', async () => {
    const { label, tag } = await linked([a]);
    whatsapp.lists.delete(label);
    whatsapp.add('Other');
    await settle();
    await links.run();
    whatsapp.add('VIP', [b]);
    await settle();
    expect(await linkOf(tag.id!)).toEqual({ on: false });
    expect(await tagged('VIP')).toEqual([a]);
  });

  it.each([true, false])('starts anew after another device switched it off, compared in between: %s', async isCompared => {
    const { label, tag } = await linked([a, b]);
    await db.settings.update(`tagLink:${number}:${tag.id}`, { value: { on: false, labelId: label } });
    if (isCompared) await links.run();
    whatsapp.lists.get(label)!.chats.delete(a);
    if (isCompared) await db.settings.update(`tagLink:${number}:${tag.id}`, { value: { on: true, labelId: label } });
    else await links.setLinked(tag, true, true);
    await settle();
    // Only a person who switches it on here says that both sides get everybody.
    expect(whatsapp.members(label)).toEqual(isCompared ? [b] : [a, b]);
    expect(links.getView().links[tag.id!].removed).toEqual(isCompared ? [a] : []);
    await links.undo(tag.id!, 'removed');
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(whatsapp.members(label)).toEqual([a, b]);
  });

  it('waits for a label that another device has just made', async () => {
    const tag = await customTagService.create({ name: 'VIP' });
    await db.settings.put({ key: `tagLink:${number}:${tag.id}`, value: { on: true, labelId: '9' }, updatedAt: new Date() } as any);
    whatsapp.add('Other');
    await settle();
    expect(await linkOf(tag.id!)).toMatchObject({ on: true });
  });
});

describe('a deleted tag', () => {
  it('leaves the label, which does not come back as a tag', async () => {
    const { label, tag } = await linked([a, b]);
    expect(await links.remove(tag, false)).toMatchObject({ isLabelLeft: false });
    await settle();
    expect(await customTagService.list()).toEqual([]);
    expect(whatsapp.members(label)).toEqual([a, b]);
  });

  it('takes the label along when the person wants it, and says when WhatsApp refuses', async () => {
    const first = await linked([a]);
    expect(await links.remove(first.tag, true)).toMatchObject({ isLabelLeft: false });
    expect(whatsapp.lists.size).toBe(0);
    const second = await linked([b], 'Lead');
    whatsapp.refusal = 'failed';
    expect(await links.remove(second.tag, true)).toMatchObject({ isLabelLeft: true });
    expect(await customTagService.list()).toEqual([]);
  });
});

describe('a tag and a label with the same name and other people', () => {
  const twins = async () => {
    const tag = await customTagService.create({ name: 'VIP' });
    await person(a, ['VIP']);
    await person(b, ['VIP']);
    invalidateContactCache();
    whatsapp.chats.add('z@c.us');
    return { tag, label: whatsapp.add('VIP', [b, c, 'z@c.us']) };
  };

  it('stay as they are until the person decides', async () => {
    const { tag, label } = await twins();
    cloud.read.mockClear();
    await settle();
    expect(links.getView().links[tag.id!]).toMatchObject({ on: false, twin: { here: 2, there: 3, both: 1, unknown: 1 } });
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(whatsapp.writes()).toEqual([]);
    expect(await linkOf(tag.id!)).toBeUndefined();
    expect(cloud.read).not.toHaveBeenCalled();
    await links.setLinked(tag, true, true);
    expect(await tagged('VIP')).toEqual([a, b, c]);
    expect(whatsapp.members(label)).toEqual([a, b, c, 'z@c.us']);
    expect(links.getView().links[tag.id!].twin).toBeUndefined();
  });

  it('are not asked about again when they are kept apart', async () => {
    const { tag } = await twins();
    await links.run();
    await links.setLinked(tag, false);
    await settle();
    expect(links.getView().links[tag.id!]?.twin).toBeUndefined();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(whatsapp.writes()).toEqual([]);
    expect(await customTagService.list()).toHaveLength(1);
  });

  it.each([['here', [], [a]], ['in WhatsApp', [a], []]])('are joined without a question when nobody has it %s', async (_where, here, there) => {
    const tag = await customTagService.create({ name: 'VIP' });
    for (const id of here) await person(id, ['VIP']);
    invalidateContactCache();
    const label = whatsapp.add('VIP', there);
    await links.run();
    expect(await linkOf(tag.id!)).toMatchObject({ on: true });
    expect(await tagged('VIP')).toEqual([a]);
    expect(whatsapp.members(label)).toEqual([a]);
  });
});

describe('a label that is missing without a certain reason', () => {
  /** The panel is opened again: only what is stored is known. */
  const reopen = () => {
    links = new TagLinks();
    (links as any).cloud = cloud;
    whatsapp.page = `page ${Math.random()}`;
  };

  it('is asked about when it was lost while the panel was closed', async () => {
    const { label, tag } = await linked([a, b, c]);
    whatsapp.lists.get(label)!.chats.delete(a);
    reopen();
    await links.run();
    expect(links.getView().links[tag.id!].removed).toEqual([]);
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
    expect(await tagged('VIP')).toEqual([a, b, c]);
    whatsapp.lists.get(label)!.chats.delete(b);
    reopen();
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([a, b]);
    // Only about those who were shown.
    await links.apply(tag.id!, 'removed', [a]);
    expect(await tagged('VIP')).toEqual([b, c]);
    expect(links.getView().links[tag.id!].removed).toEqual([b]);
    await links.undo(tag.id!, 'removed');
    expect(whatsapp.members(label)).toEqual([b, c]);
  });

  it('is asked about after WhatsApp was loaded again', async () => {
    const { label, tag } = await linked([a, b, c]);
    whatsapp.page = 'second';
    whatsapp.lists.get(label)!.chats.delete(a);
    event('remove', a, label);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b, c]);
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
  });

  it('is asked about when the chat was deleted and is back, also if WhatsApp reported the label', async () => {
    const { label, tag } = await linked([a, b, c]);
    whatsapp.lists.get(label)!.chats.delete(a);
    event('remove', a, label);
    whatsapp.removedChats[a] = Date.now() + 500;
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
    await links.undo(tag.id!, 'removed');
    expect(whatsapp.members(label)).toEqual([a, b, c]);
    // From then on it is certain again.
    await links.run();
    whatsapp.lists.get(label)!.chats.delete(a);
    await settle();
    expect(await tagged('VIP')).toEqual([b, c]);
  });
});

it('asks when the label may have moved to another chat of the same person', async () => {
  const { label, tag } = await linked([a, b, c]);
  whatsapp.chats.add('a@lid');
  whatsapp.lists.get(label)!.chats.delete(a);
  whatsapp.lists.get(label)!.chats.add('a@lid');
  event('remove', a, label);
  await settle();
  await settle();
  expect(await tagged('VIP')).toEqual([a, b, c]);
  expect(links.getView().links[tag.id!]).toMatchObject({ removed: [a], unknownChats: 1, newChats: 1, noChat: 0 });
  await person('nochat@c.us', ['VIP']);
  invalidateContactCache();
  await links.run();
  expect(links.getView().links[tag.id!].noChat).toBe(1);
});

it('does not ask because of a chat that had no contact from the start, nor because of a group', async () => {
  ['a@lid', 'group@g.us'].forEach(id => whatsapp.chats.add(id));
  const label = whatsapp.add('VIP', [...people, 'a@lid', 'group@g.us']);
  await links.run();
  const tag = await tagOf('VIP');
  expect(links.getView().links[tag.id!]).toMatchObject({ unknownChats: 1, newChats: 0 });
  whatsapp.lists.get(label)!.chats.delete(a);
  await settle();
  expect(links.getView().links[tag.id!].removed).toEqual([]);
  expect(await tagged('VIP')).toEqual(people.slice(1));
});

it.each(['apply', 'undo'] as const)('asks about everybody who may have moved to a new chat, however late, until the person has answered: %s', async answer => {
  const { label, tag } = await linked(people);
  whatsapp.chats.add('a@lid');
  whatsapp.lists.get(label)!.chats.add('a@lid');
  await settle();
  later(60 * 60_000);
  await links.run();
  whatsapp.lists.get(label)!.chats.delete(a);
  event('remove', a, label);
  await settle();
  expect(links.getView().links[tag.id!]).toMatchObject({ removed: [a], newChats: 1 });
  whatsapp.lists.get(label)!.chats.delete(b);
  await settle();
  // One question for all of them.
  expect(links.getView().links[tag.id!].removed).toEqual([a, b]);
  await (answer === 'apply' ? links.apply(tag.id!, 'removed', [a, b]) : links.undo(tag.id!, 'removed'));
  expect(await tagged('VIP')).toEqual(answer === 'apply' ? people.slice(2) : people);
  whatsapp.lists.get(label)!.chats.delete(c);
  await settle();
  expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], unknownChats: 1, newChats: 0 });
  expect(await tagged('VIP')).toEqual(people.filter(id => id !== c && (answer === 'undo' || ![a, b].includes(id))));
});

it('does not count groups when it compares a tag with a label of the same name', async () => {
  whatsapp.chats.add('group@g.us');
  await person(a, ['VIP', 'Lead', 'Paid']);
  await person(b, ['Paid']);
  // Groups can be saved as contacts too.
  await person('group@g.us', ['VIP', 'Lead', 'Paid']);
  invalidateContactCache();
  for (const name of ['VIP', 'Lead', 'Paid']) await customTagService.create({ name, color: '#000000' } as any);
  whatsapp.add('VIP', [a, 'group@g.us']);
  whatsapp.add('Lead', ['group@g.us']);
  whatsapp.add('Paid', [a, c, 'group@g.us']);
  await links.run();
  const { links: view } = links.getView();
  expect([view[(await tagOf('VIP')).id!], view[(await tagOf('Lead')).id!]]).toMatchObject([{ on: true }, { on: true }]);
  expect(view[(await tagOf('Paid')).id!].twin).toEqual({ here: 2, there: 2, both: 1, unknown: 0 });
});

describe('a contact that was deleted and saved again', () => {
  const again = async (tags: string[] = []) => { later(1000); await contactService.create({ id: a, contactInfo: { id: a, name: a }, customData: { customTags: tags } } as any); };

  it.each([true, false])('is asked about, compared in between: %s', async isCompared => {
    const { label, tag } = await linked([a, b]);
    await contactService.delete(a);
    if (isCompared) await links.run();
    await again();
    await links.run();
    expect(await tagged('VIP')).toEqual([b]);
    for (let round = 0; round < 3; round++) await settle();
    expect(await tagged('VIP')).toEqual([b]);
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!].untagged).toEqual([a]);
    await links.undo(tag.id!, 'untagged');
    expect(await tagged('VIP')).toEqual([a, b]);
    await settle();
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  });

  it('is not asked about when it has the tag again', async () => {
    const { label, tag } = await linked([a, b]);
    await contactService.delete(a);
    await links.run();
    await again(['VIP']);
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  });

  it('is asked about under its other ID too', async () => {
    whatsapp.chats.add('a@lid');
    whatsapp.linked = { [a]: 'a@lid', 'a@lid': a };
    const { label, tag } = await linked([a, b]);
    await contactService.delete(a);
    await links.run();
    await person('a@lid');
    invalidateContactCache();
    await settle();
    expect(await tagged('VIP')).toEqual([b]);
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!].untagged).toEqual(['a@lid']);
  });

  it('is asked about when that happened on another device', async () => {
    const { label, tag } = await linked([a, b]);
    // Deleting and restoring raise the version once each.
    const { version } = (await db.contacts.get(a))!;
    await db.contacts.update(a, { 'customData.customTags': [], version: version! + 2 } as any);
    invalidateContactCache();
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!].untagged).toEqual([a]);
  });
});

/** The panel was closed: a new session with what this device has stored. */
const reopen = async (ms = 24 * 60 * 60_000) => {
  later(ms);
  links = new TagLinks();
  (links as any).cloud = cloud;
};

/** The same session goes on after an hour in which nothing was compared. */
const sleep = () => later(60 * 60_000);

describe('after a while without this device', () => {
  it('a label added in WhatsApp gives the tag without a question, also after one edit of something else', async () => {
    const { label, tag } = await linked([a]);
    await reopen();
    await db.contacts.update(c, { 'customData.notes': 'x' } as any);
    invalidateContactCache();
    whatsapp.lists.get(label)!.chats.add(b);
    whatsapp.lists.get(label)!.chats.add(c);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b, c]);
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  });

  it('a tag that was given and taken off elsewhere does not come back', async () => {
    const { label, tag } = await linked([a]);
    await reopen();
    await change(b, () => ['VIP']);
    whatsapp.lists.get(label)!.chats.add(b);
    await change(b, () => []);
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(links.getView().links[tag.id!].untagged).toEqual([b]);
    // The question stays, and does not turn into an answer when the panel is opened again.
    await reopen();
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(links.getView().links[tag.id!].untagged).toEqual([b]);
    await links.apply(tag.id!, 'untagged', [b]);
    expect(whatsapp.members(label)).toEqual([a]);
    // Once answered it is not asked again.
    await reopen();
    await settle();
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  });

  it.each(['apply', 'undo'] as const)('a label that may have been taken off in WhatsApp does not come back: %s', async answer => {
    const { label, tag } = await linked([a]);
    await reopen();
    await change(b, () => ['VIP']);
    await settle();
    await settle();
    expect(whatsapp.members(label)).toEqual([a]);
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(links.getView().links[tag.id!].removed).toEqual([b]);
    if (answer === 'apply') await links.apply(tag.id!, 'removed', [b]);
    else await links.undo(tag.id!, 'removed');
    expect(await tagged('VIP')).toEqual(answer === 'apply' ? [a] : [a, b]);
    expect(whatsapp.members(label)).toEqual(answer === 'apply' ? [a] : [a, b]);
    await reopen();
    await settle();
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  });

  it('a label is not taken off without a question, because it may be newer', async () => {
    const { label, tag } = await linked([a, b]);
    await reopen();
    await change(b, () => []);
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!].untagged).toEqual([b]);
  });

  it('a computer that slept knows no more than one that was closed', async () => {
    const { label, tag } = await linked([a, b]);
    later(60 * 60_000);
    whatsapp.lists.get(label)!.chats.delete(a);
    await change(c, () => ['VIP']);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b, c]);
    expect(whatsapp.members(label)).toEqual([b]);
    expect(links.getView().links[tag.id!].removed.sort()).toEqual([a, c]);
  });

  it('what a person does here is no question', async () => {
    const { label, tag } = await linked([a, b]);
    await reopen();
    links.start(cloud);
    await change(a, () => []);
    await change(c, () => ['VIP']);
    await links.run();
    expect(whatsapp.members(label)).toEqual([b, c]);
    await settle();
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  });

  it('a tag that a person took off here, and that came back from WhatsApp, is not taken for that later', async () => {
    const { label, tag } = await linked([a, b]);
    links.start(cloud);
    later(1000);
    await change(a, () => []);
    later(1000);
    await links.run();
    expect(whatsapp.members(label)).toEqual([b]);
    later(1000);
    whatsapp.lists.get(label)!.chats.add(a);
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b]);
    sleep();
    // Gone for another reason, without anybody in this panel.
    await db.contacts.update(a, { 'customData.customTags': [] } as any);
    invalidateContactCache();
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!].untagged).toEqual([a]);
  });

  it('a tag that a person took off here is over once both sides are the same, also without a break', async () => {
    const { label, tag } = await linked([a, b]);
    links.start(cloud);
    later(1000);
    await change(a, () => []);
    later(1000);
    await links.run();
    whatsapp.lists.get(label)!.chats.add(a);
    later(1000);
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b]);
    later(1000);
    await links.run();
    // Deleted and restored on another device.
    await db.contacts.update(a, { 'customData.customTags': [], version: (await db.contacts.get(a))!.version! + 2 } as any);
    invalidateContactCache();
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!].untagged).toEqual([a]);
  });

  it('a tag that a person gave here is over once both sides are the same', async () => {
    const { label, tag } = await linked([a]);
    links.start(cloud);
    later(1000);
    await change(b, () => ['VIP']);
    later(1000);
    await links.run();
    expect(whatsapp.members(label)).toEqual([a, b]);
    later(1000);
    await links.run();
    // Taken off elsewhere on both sides, and given again while WhatsApp was loaded again.
    const elsewhere = async (tags: string[]) => { await db.contacts.update(b, { 'customData.customTags': tags } as any); invalidateContactCache(); };
    await elsewhere([]);
    whatsapp.lists.get(label)!.chats.delete(b);
    await links.run();
    whatsapp.page = 'second';
    await elsewhere(['VIP']);
    await settle();
    expect(whatsapp.members(label)).toEqual([a]);
    expect(links.getView().links[tag.id!].removed).toEqual([b]);
  });

  it('an edit during a comparison is not forgotten', async () => {
    const { label, tag } = await linked([a, b]);
    links.start(cloud);
    const list = customTagService.list;
    let isEdited = false;
    vi.spyOn(customTagService, 'list').mockImplementation(async () => {
      // The contacts were read just before.
      if (!isEdited) { isEdited = true; later(1000); await change(a, () => []); }
      return list.call(customTagService);
    });
    await links.run();
    expect(whatsapp.members(label)).toEqual([a, b]);
    whatsapp.page = 'second';
    await links.run();
    expect(whatsapp.members(label)).toEqual([b]);
    expect(links.getView().links[tag.id!].untagged).toEqual([]);
  });

  it.each(['gave', 'took off'])('what a person %s before the computer slept is no order any more', async what => {
    const { label, tag } = await linked([a, b]);
    links.start(cloud);
    // It sleeps before the comparison.
    if (what === 'gave') await change(c, () => ['VIP']);
    else await change(b, () => []);
    sleep();
    for (let round = 0; round < 3; round++) await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!]).toMatchObject(what === 'gave' ? { removed: [c], untagged: [] } : { removed: [], untagged: [b] });
  });

  it.each(['gave', 'took off'])('what a person %s counts for as long as the panel goes on comparing', async what => {
    const { label } = await linked([a, b]);
    links.start(cloud);
    cloud.read.mockResolvedValue(false);
    if (what === 'gave') await change(c, () => ['VIP']);
    else await change(b, () => []);
    later(4 * 60_000);
    await links.run();
    cloud.read.mockResolvedValue(true);
    later(4 * 60_000);
    await links.run();
    expect(whatsapp.members(label)).toEqual(what === 'gave' ? [a, b, c] : [a]);
  });

  it('a clock that was set back makes nothing new again', async () => {
    const { label, tag } = await linked([a, b]);
    links.start(cloud);
    await change(c, () => ['VIP']);
    later(-60 * 60_000);
    await change(b, () => []);
    (links as any).takenHere.clear();
    for (let round = 0; round < 3; round++) await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [c], untagged: [b] });
  });

  it('an edit that still has to reach the cloud can hide what another device did', async () => {
    const { label, tag } = await linked([a]);
    await db.contacts.update(b, { 'customData.notes': 'x' } as any);
    await db.contacts.update(b, { 'customData.notes': 'y' } as any);
    invalidateContactCache();
    await db.syncQueue.put({ id: 'waits', operationType: 'update', entityType: 'contact', entityId: b, account: currentAccount(), timestamp: Date.now(), retryCount: 0 } as any);
    await links.run();
    await db.syncQueue.clear();
    await reopen();
    // The cloud counted one edit, then the tag was given and taken off elsewhere: only one version more than here.
    await db.contacts.update(b, { 'customData.notes': 'z' } as any);
    invalidateContactCache();
    whatsapp.lists.get(label)!.chats.add(b);
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(links.getView().links[tag.id!].untagged).toEqual([b]);
  });

  it('three edits that the cloud counts as one can hide it although the version is the same', async () => {
    const { label, tag } = await linked([a]);
    for (const notes of ['x', 'y', 'z']) await db.contacts.update(b, { 'customData.notes': notes } as any);
    invalidateContactCache();
    await db.syncQueue.put({ id: 'waits', operationType: 'update', entityType: 'contact', entityId: b, account: currentAccount(), timestamp: Date.now(), retryCount: 0 } as any);
    await links.run();
    await db.syncQueue.clear();
    await reopen();
    // In the cloud: these edits, then the tag given and taken off elsewhere.
    whatsapp.lists.get(label)!.chats.add(b);
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(links.getView().links[tag.id!].untagged).toEqual([b]);
  });

  it('its own changes that still have to reach the cloud can hide it too', async () => {
    const { label: one } = await linked([a], 'One');
    const { label: two } = await linked([a], 'Two');
    const { label, tag } = await linked([a]);
    const update = contactService.updateCustomData;
    const spy = vi.spyOn(contactService, 'updateCustomData').mockImplementation(async (id, ...rest) => {
      await update.call(contactService, id, ...rest);
      await db.syncQueue.put({ id: 'waits', operationType: 'update', entityType: 'contact', entityId: id, account: currentAccount(), timestamp: Date.now(), retryCount: 1 } as any);
    });
    for (const id of [one, two]) whatsapp.lists.get(id)!.chats.add(b);
    await links.run();
    expect((await contactService.get(b))!.customData.customTags!.sort()).toEqual(['One', 'Two']);
    spy.mockRestore();
    await db.syncQueue.clear();
    await reopen();
    // The cloud counted both as one, then the third tag was given and taken off elsewhere.
    await db.contacts.update(b, { 'customData.notes': 'x' } as any);
    invalidateContactCache();
    whatsapp.lists.get(label)!.chats.add(b);
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(links.getView().links[tag.id!].untagged).toEqual([b]);
  });

  it('a question does not wait longer because the clock was set back', async () => {
    const { label, tag } = await linked([a]);
    await reopen();
    await change(b, () => ['VIP']);
    await links.run();
    later(-3 * 60 * 60_000);
    await settle();
    expect(whatsapp.members(label)).toEqual([a]);
    expect(links.getView().links[tag.id!].removed).toEqual([b]);
  });

  it('what a person did with one tag is not forgotten because of another one with a similar name', async () => {
    const { label } = await linked([a], 'Super VIP');
    const { tag } = await linked([a], 'VIP');
    links.start(cloud);
    cloud.read.mockResolvedValue(false);
    await change(b, tags => [...tags, 'Super VIP']);
    for (let minutes = 0; minutes < 12; minutes += 4) {
      later(4 * 60_000);
      // This one is not compared without a break: its link is new each time.
      (links as any).compared.delete(tag.id);
      await links.run();
      (links as any).compared.set((await tagOf('Super VIP')).id, Date.now());
    }
    expect((links as any).givenHere.has(`${b} Super VIP`)).toBe(true);
    cloud.read.mockResolvedValue(true);
    await links.run();
    expect(whatsapp.members(label)).toEqual([a, b]);
  });

  it('a device without a record asks about those who are on one side only', async () => {
    const { label, tag } = await linked([a, b]);
    await db.settings.where('key').startsWith('tagLinkState:').delete();
    await reopen();
    await change(c, () => ['VIP']);
    await change(people[3], () => ['VIP']);
    await change(people[3], () => []);
    whatsapp.lists.get(label)!.chats.add(people[3]);
    // Nobody has ever edited this one, so nobody took anything off.
    whatsapp.lists.get(label)!.chats.add(people[4]);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b, c, people[4]]);
    expect(whatsapp.members(label)).toEqual([a, b, people[3], people[4]]);
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [c], untagged: [people[3]] });
  });

  it('nothing is asked where labels cannot be changed', async () => {
    const { tag } = await linked([a, b]);
    await reopen();
    whatsapp.isEditable = false;
    await change(a, () => []);
    await change(c, () => ['VIP']);
    await settle();
    await settle();
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  });

  it('a question is asked only after the cloud was read again', async () => {
    const { label, tag } = await linked([a]);
    await reopen();
    await change(b, () => ['VIP']);
    await change(b, () => []);
    whatsapp.lists.get(label)!.chats.add(b);
    cloud.read.mockClear();
    cloud.read.mockImplementationOnce(async () => { await change(b, () => ['VIP']); return true; });
    await settle();
    expect(cloud.read).toHaveBeenCalledTimes(1);
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  });

  it('a label that is missing for a moment is no answer', async () => {
    const { label, tag } = await linked([a]);
    await reopen();
    await change(b, () => ['VIP']);
    await change(b, () => []);
    whatsapp.lists.get(label)!.chats.add(b);
    await settle();
    whatsapp.lists.get(label)!.chats.delete(b);
    await links.run();
    whatsapp.lists.get(label)!.chats.add(b);
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(links.getView().links[tag.id!].untagged).toEqual([b]);
  });

  it('a tag that was left out of a comparison does not rely on it', async () => {
    const { label, tag } = await linked([a]);
    whatsapp.add('Other', [c]);
    await links.run();
    const list = whatsapp.lists.get(label)!;
    whatsapp.lists.delete(label);
    await change(b, () => ['VIP']);
    await change(b, () => []);
    await links.run();
    list.chats.add(b);
    whatsapp.lists.set(label, list);
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(links.getView().links[tag.id!].untagged).toEqual([b]);
  });

  it('one edit can have taken the tag off', async () => {
    whatsapp.chats.delete(b);
    const { label, tag } = await linked([a]);
    await change(b, () => ['VIP']);
    await links.run();
    await change(b, () => []);
    whatsapp.chats.add(b);
    whatsapp.lists.get(label)!.chats.add(b);
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(links.getView().links[tag.id!].untagged).toEqual([b]);
  });

  it('three new labels of one person give three tags', async () => {
    const all = [];
    for (const name of ['One', 'Two', 'Three']) all.push(await linked([a], name));
    await reopen();
    for (const { label } of all) whatsapp.lists.get(label)!.chats.add(b);
    await settle();
    expect((await contactService.get(b))!.customData.customTags!.sort()).toEqual(['One', 'Three', 'Two']);
  });
});

it('asks after WhatsApp was loaded again, because nobody saw what happened in between', async () => {
  const { label, tag } = await linked([a]);
  whatsapp.page = 'second';
  await change(b, () => ['VIP']);
  await settle();
  expect(whatsapp.members(label)).toEqual([a]);
  expect(links.getView().links[tag.id!].removed).toEqual([b]);
});

it('asks when the label was seen before the tag came', async () => {
  const { label, tag } = await linked([a]);
  cloud.read.mockResolvedValue(false);
  whatsapp.lists.get(label)!.chats.add(b);
  await links.run();
  whatsapp.lists.get(label)!.chats.delete(b);
  cloud.read.mockResolvedValue(true);
  await change(b, () => ['VIP']);
  await settle();
  expect(whatsapp.members(label)).toEqual([a]);
  expect(links.getView().links[tag.id!].removed).toEqual([b]);
});

it('labels somebody again after both sides were without it', async () => {
  const { label } = await linked([a, b]);
  await change(b, () => []);
  whatsapp.lists.get(label)!.chats.delete(b);
  await links.run();
  await change(b, () => ['VIP']);
  await links.run();
  expect(whatsapp.members(label)).toEqual([a, b]);
});

it('asks about a contact that the cloud has as deleted', async () => {
  const { label, tag } = await linked([a]);
  noteInCloud(currentAccount(), b, true);
  whatsapp.lists.get(label)!.chats.add(b);
  await reopen();
  await db.settings.where('key').startsWith('tagLinkState:').delete();
  await settle();
  noteInCloud(currentAccount(), b, false);
  expect(await tagged('VIP')).toEqual([a]);
  expect(links.getView().links[tag.id!].untagged).toEqual([b]);
});

it('gives the tag to nobody without a question when WhatsApp corrects a link', async () => {
  whatsapp.chats.add('a@lid');
  const { label, tag } = await linked([a, b]);
  whatsapp.lists.get(label)!.chats.delete(a);
  whatsapp.lists.get(label)!.chats.add('a@lid');
  whatsapp.linked = { 'a@lid': 'nobody@c.us' };
  await links.run();
  await change(a, () => []);
  await links.run();
  whatsapp.linked = { 'a@lid': a, [a]: 'a@lid' };
  await settle();
  expect(await tagged('VIP')).toEqual([b]);
  expect(links.getView().links[tag.id!].untagged).toEqual([a]);
});

it('stops asking WhatsApp for a name that it keeps refusing', async () => {
  const { label, tag } = await linked([a, b]);
  await db.customTags.update(tag.id!, { name: 'Gold' });
  for (const id of [a, b]) await change(id, () => ['Gold']);
  whatsapp.refusal = 'list_rename_failed';
  whatsapp.requests = [];
  for (let round = 0; round < 6; round++) await settle();
  expect(whatsapp.writes().filter(({ type }) => type === 'RENAME_LIST')).toHaveLength(3);
  expect(links.getView().links[tag.id!].isRefused).toBe(true);
  // Another name is another question.
  whatsapp.refusal = null;
  await links.rename((await customTagService.get(tag.id!))!, 'Silver');
  await settle();
  expect(whatsapp.lists.get(label)!.name).toBe('Silver');
});

it('does not rename a tag to the name of another one', async () => {
  const { tag } = await linked([a]);
  await customTagService.create({ name: 'Gold' });
  await expect(links.rename(tag, ' Gold ')).rejects.toMatchObject({ problem: 'nameTaken' });
  expect(await tagged('VIP')).toEqual([a]);
  expect((await customTagService.list()).map(({ name }) => name).sort()).toEqual(['Gold', 'VIP']);
});

describe('two IDs of one person that WhatsApp links', () => {
  beforeEach(() => {
    whatsapp.chats = new Set(['a@lid', ...people]);
    whatsapp.linked = { 'a@lid': a, [a]: 'a@lid' };
  });

  it('the label moves to the other chat, and nothing is lost', async () => {
    const { label, tag } = await linked([a, b, c]);
    whatsapp.lists.get(label)!.chats.delete(a);
    whatsapp.lists.get(label)!.chats.add('a@lid');
    event('remove', a, label);
    await settle();
    await settle();
    expect(await tagged('VIP')).toEqual([a, b, c]);
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], unknownChats: 0 });
    await change(a, () => []);
    await settle();
    expect(whatsapp.members(label)).toEqual([b, c]);
    // The chat with the ID of the contact comes first.
    await change(a, () => ['VIP']);
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b, c]);
  });

  it('the contact has the other ID now', async () => {
    const { label } = await linked([a, b, c]);
    await db.contacts.delete(a);
    await person('a@lid', ['VIP']);
    invalidateContactCache();
    whatsapp.requests = [];
    await settle();
    expect(whatsapp.writes()).toEqual([]);
    whatsapp.lists.get(label)!.chats.delete(a);
    event('remove', a, label);
    await settle();
    expect(await tagged('VIP')).toEqual([b, c]);
  });

  it.each(['known later', 'gone for a while'])('a tag that was taken off does not come back when the link of the IDs is %s', async what => {
    const { linked: both } = whatsapp;
    if (what === 'known later') whatsapp.linked = {};
    const { label, tag } = await linked([b, c]);
    whatsapp.lists.get(label)!.chats.add('a@lid');
    await change(a, () => ['VIP']);
    if (what === 'gone for a while') {
      await links.run();
      whatsapp.linked = {};
      whatsapp.lists.get(label)!.chats.delete(a);
    }
    await links.run();
    whatsapp.lists.get(label)!.chats.delete(a);
    await change(a, () => []);
    await links.run();
    whatsapp.linked = both;
    for (let round = 0; round < 3; round++) await settle();
    expect(await tagged('VIP')).toEqual([b, c]);
    expect(links.getView().links[tag.id!].untagged).toEqual([a]);
    expect(whatsapp.members(label)).toEqual(['a@lid', b, c]);
    await links.apply(tag.id!, 'untagged', [a]);
    expect(whatsapp.members(label)).toEqual([b, c]);
    await settle();
    await settle();
    // Now somebody adds it, and everybody knows who that is.
    whatsapp.lists.get(label)!.chats.add('a@lid');
    await settle();
    expect(await tagged('VIP')).toEqual([a, b, c]);
  });

  it('a new customer with a label gets the tag as soon as the contact is saved', async () => {
    await db.contacts.delete(a);
    invalidateContactCache();
    const { label, tag } = await linked([b, c]);
    whatsapp.lists.get(label)!.chats.add('a@lid');
    await settle();
    await person(a);
    invalidateContactCache();
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b, c]);
    expect(links.getView().links[tag.id!].untagged).toEqual([]);
  });

  it('nobody is asked about a new contact, or once both sides were the same', async () => {
    const { linked: both } = whatsapp;
    whatsapp.linked = {};
    await db.contacts.delete(c);
    invalidateContactCache();
    const { label, tag } = await linked([b]);
    links.start(cloud);
    [c, 'a@lid'].forEach(id => whatsapp.lists.get(label)!.chats.add(id));
    await links.run();
    await person(c);
    await person(a, ['VIP']);
    invalidateContactCache();
    whatsapp.linked = both;
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b, c]);
    await change(a, () => []);
    await links.run();
    expect(whatsapp.members(label)).toEqual([b, c]);
    whatsapp.lists.get(label)!.chats.add('a@lid');
    await links.run();
    expect(links.getView().links[tag.id!].untagged).toEqual([]);
    expect(await tagged('VIP')).toEqual([a, b, c]);
  });

  it('the tag comes back if the person says so', async () => {
    const { linked: both } = whatsapp;
    whatsapp.linked = {};
    const { label, tag } = await linked([b, c]);
    whatsapp.lists.get(label)!.chats.add('a@lid');
    await links.run();
    await change(a, () => ['VIP']);
    await change(a, () => []);
    whatsapp.linked = both;
    await links.run();
    expect(links.getView().links[tag.id!].untagged).toEqual([a]);
    await links.undo(tag.id!, 'untagged');
    expect(await tagged('VIP')).toEqual([a, b, c]);
    await links.run();
    expect(links.getView().links[tag.id!].untagged).toEqual([]);
    await change(a, () => []);
    await settle();
    expect(whatsapp.members(label)).toEqual([b, c]);
  });

  it('two contacts stay two', async () => {
    await person('a@lid');
    invalidateContactCache();
    await linked(['a@lid', b]);
    await settle();
    expect(await tagged('VIP')).toEqual(['a@lid', b]);
  });

  it('both IDs become contacts while the label is on the other chat: nobody loses the tag without a question', async () => {
    const { label, tag } = await linked([a, b, c]);
    whatsapp.lists.get(label)!.chats.delete(a);
    whatsapp.lists.get(label)!.chats.add('a@lid');
    event('remove', a, label);
    await links.run();
    await person('a@lid');
    invalidateContactCache();
    await settle();
    await settle();
    expect(await tagged('VIP')).toEqual([a, 'a@lid', b, c]);
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
  });

  it.each(['joined to one contact', 'split into two contacts'])('a tag that was taken off does not come back when both IDs are %s between two comparisons', async how => {
    const both = whatsapp.linked;
    const { label, tag } = await linked([b, c]);
    if (how === 'joined to one contact') {
      whatsapp.linked = {};
      whatsapp.lists.get(label)!.chats.add('a@lid');
      await links.run();
      whatsapp.linked = both;
      await db.contacts.delete(a);
    } else {
      whatsapp.lists.get(label)!.chats.add('a@lid');
      await links.run();
      expect(await tagged('VIP')).toEqual([a, b, c]);
      await change(a, () => []);
    }
    await person('a@lid');
    invalidateContactCache();
    for (let round = 0; round < 3; round++) await settle();
    expect(await tagged('VIP')).toEqual([b, c]);
    expect(links.getView().links[tag.id!].untagged).toEqual(['a@lid']);
  });
});

it('asks before it joins when somebody was added on another device a moment ago', async () => {
  const tag = await customTagService.create({ name: 'VIP', color: '#000000' } as any);
  await links.run();
  whatsapp.add('VIP', [b]);
  cloud.read.mockImplementationOnce(async () => { await person(a, ['VIP']); invalidateContactCache(); return true; });
  await links.setLinked(tag, true);
  expect(links.getView().links[tag.id!].twin).toMatchObject({ here: 1, there: 1, both: 0 });
  expect(await linkOf(tag.id!)).toBeUndefined();
});

it.each(['renamed', 'deleted'])('uses the tag as it is after the cloud was read: %s', async what => {
  const tag = await customTagService.create({ name: 'VIP', color: '#000000' } as any);
  await links.run();
  cloud.read.mockImplementationOnce(async () => {
    if (what === 'renamed') await db.customTags.update(tag.id!, { name: 'Gold' });
    else await db.customTags.delete(tag.id!);
    return true;
  });
  const done = links.setLinked(tag, true);
  if (what === 'renamed') await done;
  else await expect(done).rejects.toThrow('Tag not found');
  expect([...whatsapp.lists.values()].map(({ name }) => name)).toEqual(what === 'renamed' ? ['Gold'] : []);
  expect(Boolean(await linkOf(tag.id!))).toBe(what === 'renamed');
});

it('does not go on with what it knew when the switch was turned off and on on another device', async () => {
  const { label, tag } = await linked([a, b, c]);
  const link = await linkOf(tag.id!);
  // It was off for a while, and the label was taken off one person meanwhile.
  whatsapp.lists.get(label)!.chats.delete(a);
  event('remove', a, label);
  await db.settings.put({ key: `tagLink:${number}:${tag.id}`, value: { ...link, mark: 'again' } } as any);
  await settle();
  expect(await tagged('VIP')).toEqual([a, b, c]);
  expect(whatsapp.members(label)).toEqual([b, c]);
  expect(links.getView().links[tag.id!].removed).toEqual([a]);
  await links.undo(tag.id!, 'removed');
  expect(whatsapp.members(label)).toEqual([a, b, c]);
  await links.setLinked(tag, false);
  await links.setLinked(tag, true);
  const { mark } = await linkOf(tag.id!);
  expect(mark).toBeTruthy();
  // From now on it is followed again.
  await change(c, () => []);
  await settle();
  expect(whatsapp.members(label)).toEqual([a, b]);
  await links.setLinked(tag, false);
  await links.setLinked(tag, true);
  expect((await linkOf(tag.id!)).mark).not.toBe(mark);
});

it('does nothing in WhatsApp for somebody who is not signed in, and says so', async () => {
  isSignedIn = false;
  const label = whatsapp.add('VIP', [a]);
  await links.run();
  expect(links.getView()).toMatchObject({ isKnown: false, isSignedOut: true });
  expect(whatsapp.requests).toEqual([]);
  // The tags themselves can be used.
  const tag = await customTagService.create({ name: 'Lead', color: '#000000' } as any);
  await links.rename(tag, 'Gold');
  await expect(links.setLinked(tag, true)).rejects.toThrow();
  expect(whatsapp.requests).toEqual([]);
  isSignedIn = true;
  await links.run();
  expect(links.getView().isKnown).toBe(true);
  expect(links.getView().isSignedOut).toBeFalsy();
  expect(whatsapp.members(label)).toEqual([a]);
});

it('compares soon after a sign-in or a new start', () => {
  links.start(cloud);
  const soon = vi.spyOn(links as any, 'runSoon');
  window.dispatchEvent(new Event('auth:session-changed'));
  links.start(cloud);
  expect(soon).toHaveBeenCalledTimes(2);
  links.stop();
  window.dispatchEvent(new Event('auth:session-changed'));
  expect(soon).toHaveBeenCalledTimes(2);
});

describe('while the cloud cannot be read', () => {
  const unchanged = async (prepare: (label: string, tag: any) => void | Promise<void>) => {
    const { label, tag } = await linked([a, b, c]);
    await prepare(label, tag);
    invalidateContactCache();
    cloud.read.mockResolvedValue(false);
    const stored = async () => [await db.customTags.toArray(), await db.contacts.toArray(), (await db.settings.toArray()).filter(({ key }) => ![`tagLinkState:${tag.id}`, 'tagLinkState:contacts'].includes(key))];
    const before = await stored();
    whatsapp.requests = [];
    await settle();
    await settle();
    expect(await stored()).toEqual(before);
    expect(whatsapp.writes()).toEqual([]);
    expect(links.getView().links[tag.id!].on).toBe(true);
  };

  it('a rename is not finished', () => unchanged(async (_label, tag) => {
    await db.settings.put({ key: `tagLinkState:rename:${tag.id}`, value: { from: 'VIP', to: 'Gold' } } as any);
    await person(a, ['Gold']);
  }));
  it('a link does not end with its label', () => unchanged(label => { whatsapp.lists.delete(label); whatsapp.add('Other'); }));
  it('a link does not end because the label is about something else', () => unchanged(label => {
    whatsapp.lists.set(label, { name: 'Complaints', chats: new Set([people[4]]) });
  }));
  it('a new name does not come from WhatsApp', () => unchanged(label => { whatsapp.lists.get(label)!.name = 'Gold'; }));
  it('a new name does not go to WhatsApp', () => unchanged((_label, tag) => { void db.customTags.update(tag.id, { name: 'VIP 2' }); }));
  it('nobody gets or loses anything', () => unchanged(async label => {
    whatsapp.lists.get(label)!.chats.delete(a);
    whatsapp.lists.get(label)!.chats.add(people[4]);
    await person(b);
    await person(people[5], ['VIP']);
  }));

  it.each(['apply', 'undo'] as const)('an answer is not lost without a word: %s', async answer => {
    const { label, tag } = await linked(people);
    whatsapp.lists.get(label)!.chats.clear();
    await links.run();
    const give = () => (answer === 'apply' ? links.apply(tag.id!, 'removed', people) : links.undo(tag.id!, 'removed'));
    cloud.read.mockResolvedValue(false);
    await expect(give()).rejects.toMatchObject({ problem: 'notSaved' });
    await links.run();
    expect(links.getView().links[tag.id!].removed).toEqual(people);
    whatsapp.isLoaded = false;
    await expect(give()).rejects.toMatchObject({ problem: 'notReady' });
    whatsapp.isLoaded = true;
    cloud.read.mockResolvedValue(true);
    await give();
    expect(await tagged('VIP')).toEqual(answer === 'apply' ? [] : people);
    expect(whatsapp.members(label)).toEqual(answer === 'apply' ? [] : people);
  });
});

it('joins a tag and a label only when the cloud can be read', async () => {
  await person(a, ['VIP']);
  const tag = await customTagService.create({ name: 'VIP', color: '#000000' } as any);
  invalidateContactCache();
  const label = whatsapp.add('VIP', [b]);
  await links.run();
  expect(links.getView().links[tag.id!].twin).toBeDefined();
  cloud.read.mockResolvedValue(false);
  await expect(links.setLinked(tag, true, true)).rejects.toMatchObject({ problem: 'notSaved' });
  expect(links.getView().links[tag.id!].twin).toBeDefined();
  cloud.read.mockResolvedValue(true);
  await links.setLinked(tag, true, true);
  expect(whatsapp.members(label)).toEqual([a, b]);
});

it('ends the link before the tag is taken from anybody', async () => {
  const { tag } = await linked([a, b]);
  const update = contactService.updateCustomData;
  const during: any[] = [];
  vi.spyOn(contactService, 'updateCustomData').mockImplementation(async (...args) => {
    during.push(await linkOf(tag.id!));
    return update.apply(contactService, args);
  });
  await links.remove(tag, false);
  expect(during).toEqual(Array(2).fill({ on: false, labelId: '1', name: 'VIP' }));
});

describe('labels that WhatsApp made', () => {
  it('stay linked without anybody, and are not taken over when nobody uses them', async () => {
    whatsapp.lists.set('7', { name: 'Paid', chats: new Set([a]), isPreset: true });
    whatsapp.lists.set('8', { name: 'New order', chats: new Set(), isPreset: true });
    await links.run();
    expect((await customTagService.list()).map(({ name }) => name)).toEqual(['Paid']);
    whatsapp.lists.get('7')!.chats.clear();
    event('remove', a, '7');
    await settle();
    expect(await tagged('Paid')).toEqual([]);
    await change(b, tags => [...tags, 'Paid']);
    await links.run();
    expect(whatsapp.members('7')).toEqual([b]);
  });
});

describe('what WhatsApp answers', () => {
  it('stops only the tag that it refuses', async () => {
    const first = await linked([a], 'First');
    const second = await linked([a], 'Second');
    await change(b, () => ['First', 'Second']);
    whatsapp.before = type => { whatsapp.refusal = type === 'CHANGE_LIST' && whatsapp.requests.at(-1)!.payload.listId === first.label ? 'no' : null; };
    await links.run();
    expect(whatsapp.members(first.label)).toEqual([a]);
    expect(whatsapp.members(second.label)).toEqual([a, b]);
    expect(links.getView().links[first.tag.id!].isRefused).toBe(true);
    expect(links.getView().links[second.tag.id!].isRefused).toBe(false);
  });

  it('is not waited for again for each tag', async () => {
    await linked([a], 'First');
    await linked([a], 'Second');
    await change(b, () => ['First', 'Second']);
    whatsapp.silent = ['CHANGE_LIST'];
    whatsapp.requests = [];
    await links.run();
    expect(whatsapp.writes()).toHaveLength(1);
    whatsapp.silent = [];
    await links.run();
    expect(whatsapp.members('2')).toEqual([a, b]);
  });

  it.each(['in the same session', 'after a restart'])('retries an unconfirmed rename %s without undoing it', async when => {
    const { label, tag } = await linked([a]);
    whatsapp.isDeaf = true;
    await links.rename(tag, 'Gold');
    await links.run();
    await links.run();
    expect((await customTagService.list()).map(({ name }) => name)).toEqual(['Gold']);
    expect(whatsapp.lists.get(label)!.name).toBe('VIP');
    expect((await db.settings.get(`tagLinkState:${tag.id}`))?.value.name).toBe('VIP');
    whatsapp.isDeaf = false;
    if (when === 'after a restart') await reopen(0);
    whatsapp.requests = [];
    await links.run();
    expect(whatsapp.writes()).toEqual([{ type: 'RENAME_LIST', payload: { expectedNumber: number, listId: label, name: 'Gold' } }]);
    expect(whatsapp.lists.get(label)!.name).toBe('Gold');
    expect(await tagged('Gold')).toEqual([a]);
  });

  it('changes nothing where labels cannot be changed, and brings what changes there', async () => {
    const { label } = await linked([a]);
    whatsapp.isEditable = false;
    whatsapp.lists.get(label)!.chats.add(c);
    await change(b, tags => [...tags, 'VIP']);
    whatsapp.requests = [];
    await links.run();
    expect(whatsapp.writes()).toEqual([]);
    expect(await tagged('VIP')).toEqual([a, b, c]);
  });
});

describe('a rename that stopped half way', () => {
  const half = async (tag: any) => {
    // Two of four contacts have the new name, and the panel was closed then.
    await db.settings.put({ key: `tagLinkState:rename:${tag.id}`, value: { from: 'VIP', to: 'Gold' } } as any);
    await person(a, ['Gold']);
    await person(b, ['Gold']);
    invalidateContactCache();
  };

  it('is finished with the next comparison', async () => {
    const { label, tag } = await linked(people.slice(0, 4));
    await half(tag);
    await links.run();
    expect(await tagged('Gold')).toEqual(people.slice(0, 4));
    expect(await tagged('VIP')).toEqual([]);
    expect(whatsapp.lists.get(label)!.name).toBe('Gold');
    expect(whatsapp.members(label)).toEqual(people.slice(0, 4));
    expect(await db.settings.get(`tagLinkState:rename:${tag.id}`)).toBeUndefined();
  });

  it('is finished before another rename or the deletion', async () => {
    const { tag } = await linked(people.slice(0, 4));
    await half(tag);
    const update = await links.rename(tag, 'Silver');
    expect(await tagged('Silver')).toEqual(people.slice(0, 4));
    expect(update([{ id: a, customData: { customTags: ['VIP'] } } as any])[0].customData.customTags).toEqual(['Silver']);
    await db.settings.put({ key: `tagLinkState:rename:${tag.id}`, value: { from: 'Silver', to: 'Bronze' } } as any);
    await person(a, ['Bronze']);
    invalidateContactCache();
    await links.remove({ ...tag, name: 'Silver' }, false);
    expect((await contactService.list()).flatMap(({ customData }) => customData.customTags)).toEqual([]);
  });

  it('on another device is asked about after a while, not taken for a removal', async () => {
    const { label, tag } = await linked(people.slice(0, 4));
    await half(tag);
    await db.settings.delete(`tagLinkState:rename:${tag.id}`);
    await settle();
    expect(links.getView().links[tag.id!].untagged).toEqual([]);
    later(11 * 60_000);
    await links.run();
    expect(links.getView().links[tag.id!].untagged).toEqual([a, b]);
    expect(whatsapp.members(label)).toEqual(people.slice(0, 4));
    await links.undo(tag.id!, 'untagged');
    expect(await tagged('VIP')).toEqual(people.slice(0, 4));
  });
});

it('asks when many people lost the tag here, but not after a person took it off on this device', async () => {
  const { label, tag } = await linked(people);
  for (const id of people) await person(id);
  invalidateContactCache();
  await settle();
  expect(links.getView().links[tag.id!].untagged).toEqual(people);
  expect(whatsapp.members(label)).toEqual(people);
  await links.undo(tag.id!, 'untagged');
  expect(await tagged('VIP')).toEqual(people);
  links.start(cloud);
  for (const id of people) await change(id, () => []);
  await links.run();
  expect(whatsapp.members(label)).toEqual([]);
});

describe('a label that is about something else now', () => {
  it('is left alone when the switch is turned on again', async () => {
    const { label, tag } = await linked([a, b]);
    await links.setLinked(tag, false);
    whatsapp.lists.set(label, { name: 'Complaints', chats: new Set([c]) });
    await links.setLinked(tag, true);
    expect(whatsapp.lists.get(label)!.name).toBe('Complaints');
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(await tagged('Complaints')).toEqual([c]);
    expect([...whatsapp.lists.values()].map(({ name, chats }) => [name, [...chats].sort()])).toEqual([['Complaints', [c]], ['VIP', [a, b]]]);
  });

  it('ends the link when WhatsApp uses the ID again', async () => {
    const { label, tag } = await linked([a, b]);
    whatsapp.lists.set(label, { name: 'Complaints', chats: new Set([c]) });
    await links.run();
    await links.run();
    expect(await linkOf(tag.id!)).toEqual({ on: false, labelId: label, name: 'VIP' });
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(await tagged('Complaints')).toEqual([c]);
    expect(whatsapp.members(label)).toEqual([c]);
  });

  it('comes as a new tag after the tag was deleted together with its label', async () => {
    const { label, tag } = await linked([a]);
    await links.remove(tag, true);
    expect(await linkOf(tag.id!)).toEqual({ on: false, labelId: label, name: 'VIP' });
    await settle();
    expect(await linkOf(tag.id!)).toEqual({ on: false });
    whatsapp.add('VIP', [b], label);
    await links.run();
    expect(await tagged('VIP')).toEqual([b]);
    // Its ID is never one that was used before: the cloud would refuse it.
    const ids = [(await tagOf('VIP')).id!];
    await db.customTags.clear();
    await links.remove({ ...tag, id: ids[0] } as any, true).catch(() => {});
    whatsapp.lists.clear();
    await settle();
    whatsapp.add('VIP', [b], label);
    await links.run();
    ids.push((await tagOf('VIP')).id!);
    expect(new Set([tag.id, ...ids]).size).toBe(3);
  });

  it('is not deleted together with the tag', async () => {
    const { label, tag } = await linked([a]);
    whatsapp.lists.set(label, { name: 'Complaints', chats: new Set([c]) });
    expect(await links.remove(tag, true)).toMatchObject({ isLabelLeft: true });
    expect(whatsapp.members(label)).toEqual([c]);
  });
});

describe('when the panel is stopped in between', () => {
  const others = {
    number: () => setOpenNumber('6590000000@c.us'),
    cover: () => setCover('CONNECTING'),
    permission: () => {
      vi.spyOn(authService, 'getState').mockReturnValue({ ...authService.getState(), lastPermissions: { pages: {}, operations: { 'contacts:update': false } } } as any);
    },
  };

  const allOthers = Object.keys(others) as Array<keyof typeof others>;

  it.each(allOthers.flatMap(what => [[what, 'cloud'], [what, 'WhatsApp']] as const))('no label is made: %s, while the %s is read', async (what, where) => {
    const tag = await customTagService.create({ name: 'VIP', color: '#000000' } as any);
    await links.run();
    whatsapp.requests = [];
    cloud.read.mockImplementationOnce(async () => {
      if (where === 'cloud') others[what]();
      else whatsapp.before = () => others[what]();
      return true;
    });
    await expect(links.setLinked(tag, true)).rejects.toThrow();
    expect(whatsapp.writes()).toEqual([]);
    expect((await db.settings.toArray()).filter(({ key }) => key.startsWith('tagLink:'))).toEqual([]);
  });

  it.each(allOthers)('no label is deleted: %s', async what => {
    const { label, tag } = await linked([a]);
    whatsapp.before = type => { if (type === 'GET_LISTS') others[what](); };
    await expect(links.remove(tag, true)).rejects.toThrow();
    expect(whatsapp.lists.has(label)).toBe(true);
  });

  it.each(allOthers)('a request that waited is not for what is open now: %s', async what => {
    const { tag } = await linked([a]);
    const before = await db.settings.toArray();
    whatsapp.requests = [];
    let go!: () => void;
    const busy = links.whileTagsChange(() => new Promise<void>(resolve => { go = resolve; }));
    const waiting = [
      links.setLinked(tag, false), links.rename(tag, 'Gold'), links.remove(tag, true), links.apply(tag.id!, 'removed', [a]), links.undo(tag.id!, 'removed'),
    ].map(work => expect(work).rejects.toThrow());
    await vi.waitFor(() => expect(go).toBeDefined());
    others[what]();
    go();
    await Promise.all([busy, ...waiting]);
    expect(whatsapp.requests).toEqual([]);
    expect(await db.settings.toArray()).toEqual(before);
    expect(await tagged('VIP')).toEqual([a]);
  });

  it.each(Object.keys(others) as Array<keyof typeof others>)('nothing more is written: %s', async what => {
    const { label } = await linked([a, b]);
    const state = await db.settings.toArray();
    await change(c, tags => [...tags, 'VIP']);
    whatsapp.lists.get(label)!.chats.add(people[3]);
    whatsapp.add('Later', [a]);
    whatsapp.requests = [];
    cloud.read.mockImplementationOnce(async () => { others[what](); return true; });
    await links.run();
    expect(whatsapp.writes()).toEqual([]);
    expect(await tagged('VIP')).toEqual([a, b, c]);
    expect((await customTagService.list()).map(({ name }) => name)).toEqual(['VIP']);
    expect(await db.settings.toArray()).toEqual(state);
  });

  it('stops between two people', async () => {
    const { label } = await linked([a]);
    [b, c, people[3]].forEach(id => whatsapp.lists.get(label)!.chats.add(id));
    const update = contactService.updateCustomData;
    const spy = vi.spyOn(contactService, 'updateCustomData').mockImplementation(async (...args) => {
      const result = await update.apply(contactService, args);
      others.number();
      return result;
    });
    await links.run();
    expect(spy).toHaveBeenCalledOnce();
  });

  it('stops between two parts of a large change', async () => {
    await linked([a]);
    for (let index = 0; index < 60; index++) { whatsapp.chats.add(`m${index}@c.us`); await person(`m${index}@c.us`, ['VIP']); }
    invalidateContactCache();
    whatsapp.requests = [];
    whatsapp.before = type => { if (type === 'CHANGE_LIST') others.number(); };
    await links.run();
    expect(whatsapp.writes()).toHaveLength(1);
  });

  it('a rename stops, and goes on later', async () => {
    const { tag } = await linked([a, b, c]);
    const { name } = getCurrentDatabase();
    switchUserDatabase('tag-links-2');
    await person(b, ['VIP']);
    switchUserDatabase('tag-links');
    invalidateContactCache();
    const update = contactService.updateCustomData;
    const spy = vi.spyOn(contactService, 'updateCustomData').mockImplementationOnce(async (...args) => {
      const result = await update.apply(contactService, args);
      switchUserDatabase('tag-links-2');
      invalidateContactCache();
      return result;
    });
    await expect(links.rename(tag, 'Gold')).rejects.toThrow();
    expect(spy).toHaveBeenCalledOnce();
    expect((await db.contacts.get(b))!.customData.customTags).toEqual(['VIP']);
    expect(await db.customTags.count()).toBe(0);
    await db.contacts.clear();
    switchUserDatabase('tag-links');
    invalidateContactCache();
    expect(getCurrentDatabase().name).toBe(name);
    await links.run();
    expect(await tagged('Gold')).toEqual([a, b, c]);
  });

  describe('at any moment', () => {
    const both = ['VIP', 'Old', 'Half', 'Off', 'Gone', 'Reused'];
    /** Something to do of every kind. */
    const prepare = async () => {
      const ids: Record<string, string> = {};
      for (const name of both) {
        const { id } = await customTagService.create({ name, id: name, color: '#000000' } as any);
        ids[name] = whatsapp.add(name, [a, b]);
        await db.settings.put({ key: `tagLink:${number}:${id}`, value: { on: name !== 'Off', labelId: ids[name], name } } as any);
        await db.settings.put({ key: `tagLinkState:${id}`, value: { labelId: ids[name], name, members: [a, b] } } as any);
      }
      for (const id of [a, b]) await person(id, both);
      await db.settings.bulkPut([
        { key: 'tagLinkState:rename:Half', value: { from: 'Half', to: 'Whole' } },
        { key: 'tagLinkState:rename:nothing', value: { from: 'x', to: 'y' } },
      ] as any);
      invalidateContactCache();
      return ids;
    };
    const everything = async () => JSON.stringify([await db.customTags.toArray(), await db.contacts.toArray(), await db.settings.toArray()]);
    const works: Record<string, (tag: any) => Promise<unknown>> = {
      compare: () => links.run(),
      rename: tag => links.rename(tag, 'Gold'),
      remove: tag => links.remove(tag, true),
      'switch off': tag => links.setLinked(tag, false),
      'switch on': tag => links.setLinked({ ...tag, id: 'Off' }, true),
      undo: () => links.undo('VIP', 'removed'),
    };

    it.each(Object.keys(works))('nothing more is changed: %s', async what => {
      let isOver = false;
      let moments = 0;
      while (!isOver) {
        // With the same content in both, any change that goes on would be seen.
        switchUserDatabase('tag-links-2');
        whatsapp.lists.clear();
        for (const database of ['tag-links-2', 'tag-links']) {
          switchUserDatabase(database);
          await Promise.all([db.contacts.clear(), db.settings.clear(), db.customTags.clear()]);
          await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
          whatsapp.lists.clear();
          (whatsapp as any).nextId = 1;
          const ids = await prepare();
          whatsapp.lists.delete(ids.Gone);
          whatsapp.lists.set(ids.Reused, { name: 'Complaints', chats: new Set([c]) });
          whatsapp.lists.get(ids.Old)!.name = 'New';
          whatsapp.lists.get(ids.VIP)!.chats = new Set([a, c, people[3]]);
          whatsapp.lists.get(ids.Off)!.chats = new Set([a, b]);
        }
        whatsapp.add('Fresh', [a]);
        links = new TagLinks();
        (links as any).cloud = cloud;
        (links as any).compared.set('VIP', Date.now() - 60_000);
        (links as any).seenLabel.set(`1 ${b}`, {
          at: Date.now() - 60_000, chats: [b], sightings: new Map([[b, Date.now() - 60_000]]),
        });
        (links as any).firstSeen.set(`1 person VIP ${b}`, Date.now() - 30_000);
        (links as any).database = getCurrentDatabase().name;
        (links as any).firstSeen.set('5 label Gone', Date.now() - 60_000);
        (links as any).page = whatsapp.page;
        const tag = await customTagService.get('VIP');
        switchUserDatabase('tag-links-2');
        const before = await everything();
        switchUserDatabase('tag-links');
        invalidateContactCache();
        whatsapp.requests = [];
        let step = 0;
        let writes = -1;
        const leave = async () => {
          if (step++ !== moments) return;
          switchUserDatabase('tag-links-2');
          setOpenNumber('6590000000@c.us');
          invalidateContactCache();
          writes = whatsapp.writes().length;
        };
        // What happens inside of a service is up to the service.
        let inside = 0;
        const { settings } = getCurrentDatabase();
        const spies = ([
          [settings, 'get'], [settings, 'toArray'], [settings, 'put'], [settings, 'delete'],
          [settingService, 'list'], [settingService, 'set'],
          [customTagService, 'list'], [customTagService, 'get'], [customTagService, 'rename'], [customTagService, 'create'],
          [contactService, 'list'], [contactService, 'get'], [contactService, 'updateCustomData'],
        ] as Array<[any, string]>).map(([service, name]) => {
          const original = service[name];
          return vi.spyOn(service, name).mockImplementation(async (...args: any[]) => {
            inside += service === settings ? 0 : 1;
            try {
              return await original.apply(service, args);
            } finally {
              inside -= service === settings ? 0 : 1;
              if (inside === 0) await leave();
            }
          });
        });
        whatsapp.before = type => { if (type !== 'GET_LISTS') void leave(); };
        await works[what](tag).catch(() => {});
        spies.forEach(spy => spy.mockRestore());
        whatsapp.before = () => {};
        isOver = writes < 0;
        if (!isOver) {
          expect(await everything(), `moment ${moments}`).toBe(before);
          // A request that was on its way may arrive.
          expect(whatsapp.writes().length, `moment ${moments}`).toBeLessThanOrEqual(writes);
        }
        setOpenNumber(number);
        moments += 1;
      }
      expect(moments).toBeGreaterThan(3);
      switchUserDatabase('tag-links-2');
      await Promise.all([db.contacts.clear(), db.settings.clear(), db.customTags.clear()]);
      switchUserDatabase('tag-links');
    }, 60_000);
  });

  it('starts without what an earlier session has noted', async () => {
    const { label, tag } = await linked([a, b]);
    event('remove', a, label);
    switchUserDatabase('tag-links-2');
    await Promise.all([db.contacts.clear(), db.settings.clear(), db.customTags.clear()]);
    invalidateContactCache();
    await db.settings.bulkPut([
      { key: 'cloudSyncEnabled', value: false },
      { key: `tagLink:${number}:${tag.id}`, value: { on: true, labelId: label, name: 'VIP' } },
      { key: `tagLinkState:${tag.id}`, value: { labelId: label, name: 'VIP', members: [a, b] } },
    ] as any);
    await db.customTags.put({ ...tag } as any);
    await person(a, ['VIP']);
    await person(b, ['VIP']);
    whatsapp.lists.get(label)!.chats.delete(a);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
    await Promise.all([db.contacts.clear(), db.settings.clear(), db.customTags.clear()]);
    switchUserDatabase('tag-links');
  });
});

it('follows what is changed beside the chat', async () => {
  const { label } = await linked([a, b, c]);
  links.start(cloud);
  const soon = vi.spyOn(links as any, 'runSoon');
  const send = vi.fn();
  const companion = new ChatCompanionService({ send, getContact: async () => null, may: () => true });
  for (const id of [a, b, c]) await companion.save({ contactId: id, removeTag: 'VIP' } as any);
  await companion.save({ contactId: people[3], addTags: ['VIP'] } as any);
  expect(send.mock.calls.map(([, answer]) => answer)).toEqual(Array(4).fill({ success: true }));
  await vi.waitFor(() => expect(soon).toHaveBeenCalledTimes(4));
  await links.run();
  // A person took off all of them here, so nobody is asked.
  expect(whatsapp.members(label)).toEqual([people[3]]);
});

it('only one tab compares at a time', async () => {
  let last: Promise<unknown> = Promise.resolve();
  const request = vi.fn((_name: string, run: () => Promise<unknown>) => (last = last.then(run, run)));
  vi.stubGlobal('navigator', { ...navigator, locks: { request } });
  whatsapp.add('VIP', [a]);
  const other = new TagLinks();
  (other as any).cloud = cloud;
  let running = 0;
  let most = 0;
  whatsapp.before = async type => {
    if (type !== 'GET_LISTS') return;
    most = Math.max(most, ++running);
    await new Promise(resolve => setTimeout(resolve, 5));
    running -= 1;
  };
  await Promise.all([links.run(), other.run()]);
  vi.unstubAllGlobals();
  expect(most).toBe(1);
  expect(request.mock.calls.map(([name]) => name)).toEqual(Array(2).fill(`tags:${getCurrentDatabase().name}`));
});

it('keeps who was compared on this device, and the link for all devices', async () => {
  const { planSettingsSync } = await import('../../../src/services/sync/settingsSyncManager');
  await linked([a]);
  const { toUpload } = planSettingsSync([], await dbUtils.getSettings());
  expect(toUpload.map(({ key }) => key).filter(key => key.startsWith('tagLink'))).toEqual([expect.stringContaining(`tagLink:${number}:wa-label-${number}-1`)]);
});

it('notices edits here, but not its own', async () => {
  await linked([a, b]);
  const soon = vi.spyOn(links as any, 'runSoon');
  links.start(cloud);
  soon.mockClear();
  whatsapp.lists.get('1')!.chats.add(c);
  await links.run();
  expect(await tagged('VIP')).toEqual([a, b, c]);
  expect(soon).not.toHaveBeenCalled();
  await change(a, () => []);
  expect(soon).toHaveBeenCalledOnce();
});

describe('reading WhatsApp lists in the background', () => {
  const tick = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await (links as any).queue;
  };
  const notify = (type = 'LISTS_CHANGED') => (whatsappService as any).dispatchContentMessage({ type });
  const start = async () => {
    const now = Date.now();
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], now });
    const { label } = await linked([a, b]);
    links.start(cloud);
    await tick(1000);
    whatsapp.requests = [];
    cloud.read.mockClear();
    return label;
  };

  it('reads memory every fifteen seconds and compares unchanged lists only after two minutes', async () => {
    const label = await start();
    const read = vi.spyOn(cloud, 'isRead');
    const contacts = vi.spyOn(contactService, 'list');
    whatsapp.chats = new Set([...whatsapp.chats].reverse());
    whatsapp.lists.get(label)!.chats = new Set([b, a]);
    await tick(14_100);
    expect(whatsapp.requests.map(r => r.type)).toEqual(['GET_LISTS']);
    await tick(105_899);
    // The eighth read belongs to the full comparison one millisecond later.
    expect(whatsapp.requests).toHaveLength(7);
    expect(read).not.toHaveBeenCalled();
    expect(contacts).not.toHaveBeenCalled();
    await tick(1);
    expect(whatsapp.requests).toHaveLength(8);
    expect(contacts).toHaveBeenCalledOnce();
    expect(cloud.read).not.toHaveBeenCalled();
    expect(whatsapp.writes()).toEqual([]);
  });

  it('groups bursts, limits reads and handles focus, chat switches and stop', async () => {
    await start();
    notify();
    notify('UPDATE_LABEL_EVENT');
    window.dispatchEvent(new Event('focus'));
    await tick(4999);
    expect(whatsapp.requests).toEqual([]);
    await tick(1);
    expect(whatsapp.requests).toHaveLength(1);
    await tick(5000);
    notify();
    await tick(500);
    notify();
    await tick(499);
    expect(whatsapp.requests).toHaveLength(1);
    await tick(1);
    expect(whatsapp.requests).toHaveLength(2);
    await tick(5000);
    notify('LISTS_FOCUS');
    await tick(0);
    expect(whatsapp.requests).toHaveLength(3);
    await tick(5000);
    window.dispatchEvent(new Event('focus'));
    await tick(0);
    expect(whatsapp.requests).toHaveLength(4);
    notify();
    links.stop();
    window.dispatchEvent(new Event('focus'));
    notify('LISTS_FOCUS');
    await tick(150_000);
    expect(whatsapp.requests).toHaveLength(4);
  });

  it('finds a silent addition, reads the cloud before editing and confirms a removal on schedule', async () => {
    const label = await start();
    const list = whatsapp.lists.get(label)!;
    list.chats.add(c);
    cloud.read.mockImplementationOnce(async () => {
      expect(await tagged('VIP')).toEqual([a, b]);
      return true;
    });
    await tick(14_100);
    expect(await tagged('VIP')).toEqual([a, b, c]);
    expect(cloud.read).toHaveBeenCalledOnce();
    list.chats.delete(a);
    notify();
    await tick(5000);
    await tick(29_999);
    expect(await tagged('VIP')).toEqual([a, b, c]);
    await tick(1100);
    expect(await tagged('VIP')).toEqual([b, c]);
    expect(cloud.read).toHaveBeenCalledTimes(2);
    expect(whatsapp.writes()).toEqual([]);
  });

  it('keeps the deadline of an edit made during a comparison', async () => {
    const label = await start();
    const list = customTagService.list;
    whatsapp.isEditable = false;
    notify();
    vi.spyOn(customTagService, 'list').mockImplementationOnce(async () => {
      await change(c, () => ['VIP']);
      return list.call(customTagService);
    });
    await tick(5000);
    expect(links.getView().isEditable).toBe(false);
    expect(whatsapp.members(label)).toEqual([a, b]);
    whatsapp.isEditable = true;
    await tick(1000);
    expect(whatsapp.members(label)).toEqual([a, b, c]);
  });

  it('uses only label memory while hidden until a label changes', async () => {
    const label = await start();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const contacts = vi.spyOn(contactService, 'list');
    await tick(135_100);
    expect(contacts).not.toHaveBeenCalled();
    expect(whatsapp.requests.length).toBeGreaterThan(0);
    whatsapp.lists.get(label)!.chats.add(c);
    await tick(15_000);
    expect(await tagged('VIP')).toEqual([a, b, c]);
  });

  it('rechecks a rename that was immediately reversed', async () => {
    const label = await start();
    await links.rename(await tagOf('VIP'), 'Gold');
    await tick(1000);
    expect(whatsapp.lists.get(label)!.name).toBe('Gold');
    whatsapp.lists.get(label)!.name = 'VIP';
    notify();
    await tick(5000);
    expect(await tagged('VIP')).toEqual([a, b]);
  });

  it('starts over after a list read times out and the same labels return', async () => {
    await start();
    const contacts = vi.spyOn(contactService, 'list');
    whatsapp.silent = ['GET_LISTS'];
    await tick(15_000);
    expect(links.getView().isKnown).toBe(false);
    whatsapp.silent = [];
    await tick(15_000);
    expect(contacts).toHaveBeenCalledOnce();
    expect(links.getView().isKnown).toBe(true);
  });

  it.each(['isRead', 'read'] as const)('backs off failed cloud %s and reads both sides again on recovery', async stage => {
    const label = await start();
    const list = whatsapp.lists.get(label)!;
    list.chats.add(c);
    const check = vi.fn(async () => false);
    cloud[stage] = check;
    notify();
    await tick(5000);
    expect(check).toHaveBeenCalledOnce();
    for (const wait of [15, 30, 60, 120, 240, 300, 300]) {
      const count = check.mock.calls.length;
      await tick(wait * 1000 - 1);
      links.refresh();
      await tick(0);
      expect(check).toHaveBeenCalledTimes(count);
      await tick(1);
      links.refresh();
      await tick(0);
      expect(check).toHaveBeenCalledTimes(count + 1);
      expect(await tagged('VIP')).toEqual([a, b]);
    }
    check.mockResolvedValue(true);
    cloud.read = vi.fn(async () => { list.chats.delete(c); list.chats.add(people[3]); return true; });
    await tick(300_000);
    links.refresh();
    await tick(0);
    expect(await tagged('VIP')).toEqual([a, b, people[3]]);
  });

  it('keeps an overdue edit ahead of the next scheduled comparison', async () => {
    const label = await start();
    await change(c, () => ['VIP']);
    later(1100);
    (links as any).scheduleComparison(120_000);
    await tick(1000);
    expect(whatsapp.members(label)).toEqual([a, b, c]);
  });

  it('reads again after a write without repeating it', async () => {
    const label = await start();
    whatsapp.before = type => {
      if (type === 'CHANGE_LIST') { notify(); notify(); notify('UPDATE_LABEL_EVENT'); }
    };
    await change(c, () => ['VIP']);
    await tick(1000);
    expect(whatsapp.members(label)).toEqual([a, b, c]);
    const count = whatsapp.requests.length;
    await tick(5000);
    expect(whatsapp.requests).toHaveLength(count + 1);
    await tick(60_000);
    expect(whatsapp.writes()).toHaveLength(1);
    expect(cloud.read).toHaveBeenCalledOnce();
  });
});

describe('a restart after a WhatsApp write had no effect', () => {
  const restart = async () => {
    links.stop();
    invalidateContactCache();
    whatsapp.page = 'reloaded';
    whatsapp.refusal = null;
    whatsapp.requests = [];
    await reopen(0);
  };

  it.each([
    { edit: 'adding', before: [a], after: [a, b], removed: [b], untagged: [] },
    { edit: 'removing', before: [a, b], after: [a], removed: [], untagged: [b] },
  ])('asks before changing either side after $edit a tag in WA Pro', async ({ before, after, removed, untagged }) => {
    const { label, tag } = await linked(before);
    links.start(cloud);
    whatsapp.refusal = 'failed';
    await change(b, () => after.includes(b) ? ['VIP'] : []);
    await links.run();
    expect(whatsapp.writes()).toEqual([{ type: 'CHANGE_LIST', payload: { expectedNumber: number, listId: label, add: removed, remove: untagged } }]);
    expect(links.getView().links[tag.id!].isRefused).toBe(true);
    expect((await db.settings.get(`tagLinkState:${tag.id}`))?.value.members).toEqual(before);

    await restart();
    const editContact = vi.spyOn(contactService, 'updateCustomData');
    await links.run();
    for (const delay of [31_000, 120_000, 11 * 60_000]) {
      later(delay);
      await links.run();
      expect(links.getView().links[tag.id!]).toMatchObject({ removed, untagged });
      expect(await tagged('VIP')).toEqual(after);
      expect(whatsapp.members(label)).toEqual(before);
      expect(editContact).not.toHaveBeenCalled();
      expect(whatsapp.writes()).toEqual([]);
    }
  });

  it('warns when the label remains and keeps its disabled link across a restart', async () => {
    links = tagLinks;
    const { label, tag } = await linked([a]);
    const remove = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('WPP', {
      conn: { getMyUserId: () => number },
      lists: { remove },
      whatsapp: { LabelStore: { get: (id: string) => whatsapp.lists.has(id) && {
        labelItemCollection: { _models: whatsapp.members(id).map(parentId => ({ parentId, parentType: 'Chat' })) },
      } } },
    });
    const showAlert = vi.fn();
    const panel = renderHook(() => useCustomTags(vi.fn(), showAlert, (key: string) => key));
    try {
      const now = Date.now();
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now });
      vi.mocked(whatsappService.request).mockImplementation(async (type, payload) => {
        if (type !== 'DELETE_LIST') return whatsapp.request(type, payload);
        const answer = deleteList(payload.listId);
        await vi.advanceTimersByTimeAsync(3100);
        return answer;
      });
      await act(async () => { await panel.result.current.deleteTag(tag, true); });
      expect(remove).toHaveBeenCalledExactlyOnceWith(label);
      expect(showAlert).toHaveBeenCalledExactlyOnceWith({ title: 'warning', message: 'ctLabelLeft', type: 'warning' });
    } finally {
      panel.unmount();
      vi.unstubAllGlobals();
      vi.mocked(whatsappService.request).mockImplementation(whatsapp.request);
    }
    const disabled = { on: false, labelId: label, name: 'VIP' };
    expect(await linkOf(tag.id!)).toEqual(disabled);
    whatsapp.lists.get(label)!.chats.add(b);
    await restart();
    await settle();
    expect(await linkOf(tag.id!)).toEqual(disabled);
    expect(await customTagService.list()).toEqual([]);
    expect(await tagged('VIP')).toEqual([]);
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(whatsapp.writes()).toEqual([]);
  });
});

it('keeps only confirmed members through failed writes and asks after a restart', async () => {
  const { label, tag } = await linked([a, b]);
  await change(a, () => []);
  await change(c, () => ['VIP']);
  whatsapp.isDeaf = true;
  await links.run();
  expect(links.getView().links[tag.id!].isRefused).toBe(true);
  expect((await db.settings.get(`tagLinkState:${tag.id}`))?.value.members).toEqual([a, b]);
  whatsapp.isDeaf = false;
  whatsapp.requests = [];
  links = new TagLinks();
  await settle();
  await settle();
  expect(await tagged('VIP')).toEqual([b, c]);
  expect(whatsapp.members(label)).toEqual([a, b]);
  expect(whatsapp.writes()).toEqual([]);
  expect(links.getView().links[tag.id!]).toMatchObject({ removed: [c], untagged: [a] });
});

it('asks again after a reload even when a previous page had already seen a removal', async () => {
  const { tag, label } = await linked([a, b]);
  whatsapp.lists.get(label)!.chats.delete(a);
  await links.run();
  later(31_000);
  whatsapp.page = 'next';
  await links.run();
  expect(links.getView().links[tag.id!].removed).toEqual([]);
  event('remove', a, label);
  later(30_000);
  await links.run();
  expect(links.getView().links[tag.id!].removed).toEqual([a]);
  expect(await tagged('VIP')).toEqual([a, b]);
});

describe('confirming label changes', () => {
  const saved = async (tag: any) => (await db.settings.get(`tagLinkState:${tag.id}`))?.value;
  it.each([a, 'a@lid'])('asks if either linked chat was deleted after seeing the label on %s', async carrier => {
    whatsapp.linked = { [a]: 'a@lid', 'a@lid': a };
    whatsapp.chats.add('a@lid');
    const { tag, label } = await linked([a, b]);
    const chats = whatsapp.lists.get(label)!.chats;
    chats.delete(a);
    chats.add(carrier);
    await links.run();
    later(100);
    whatsapp.removedChats['a@lid'] = Date.now();
    whatsapp.chats.delete('a@lid');
    chats.delete(carrier);
    event('remove', carrier, label);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
  });

  it('starts the confirmation over after an unreadable collection', async () => {
    const { tag, label } = await linked([a, b]);
    whatsapp.lists.get(label)!.chats.delete(a);
    await links.run();
    const before = await saved(tag);
    const request = vi.mocked(whatsappService.request);
    request.mockImplementation(async (type, payload) => {
      const answer = await whatsapp.request(type, payload);
      if (type === 'GET_LISTS') Object.assign(answer.lists[0], { unreadable: true, chats: [] });
      return answer;
    });
    later(31_000);
    await settle();
    expect(await saved(tag)).toEqual(before);
    request.mockImplementation(whatsapp.request);
    await links.run();
    later(29_999);
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b]);
    later(1);
    await links.run();
    expect(await tagged('VIP')).toEqual([b]);
  });

  it.each(['none', 'other chat', 'matching', 'cancelled'])('requires the last chat removal when a label empties: %s', async kind => {
    const { tag, label } = await linked([a]);
    whatsapp.lists.get(label)!.chats.clear();
    if (kind !== 'none') event('remove', kind === 'other chat' ? b : a, label);
    if (kind === 'cancelled') event('add', a, label);
    await links.run();
    later(29_999);
    await links.run();
    expect(await tagged('VIP')).toEqual([a]);
    later(1);
    await links.run();
    expect(await tagged('VIP')).toEqual(kind === 'matching' ? [] : [a]);
    expect(links.getView().links[tag.id!].removed).toEqual(kind === 'matching' ? [] : [a]);
  });

  it.each(['removed', 'untagged'] as const)('keeps the last unanswered member of a mass removal: %s', async side => {
    const { tag, label } = await linked([a, b, c]);
    const chats = whatsapp.lists.get(label)!.chats;
    if (side === 'removed') chats.clear();
    else for (const id of [a, b, c]) await change(id, () => []);
    await settle();
    expect(links.getView().links[tag.id!][side]).toEqual([a, b, c]);
    expect((await saved(tag)).asked).toEqual([a, b, c]);
    for (const id of [b, c]) {
      if (side === 'removed') chats.add(id);
      else await change(id, () => ['VIP']);
    }
    await settle();
    expect((await saved(tag)).asked).toEqual([a]);
    await reopen(0);
    await settle();
    expect(links.getView().links[tag.id!][side]).toEqual([a]);
    expect(whatsapp.writes()).toEqual([]);
    await links.apply(tag.id!, side, [a]);
    await settle();
    expect(await tagged('VIP')).toEqual([b, c]);
    expect(whatsapp.members(label)).toEqual([b, c]);
    expect((await saved(tag)).asked).toBeUndefined();
  });

  it('asks about a late removal after the tag was given back', async () => {
    const { tag, label } = await linked([a, b]);
    links.start(cloud);
    whatsapp.silent = ['CHANGE_LIST'];
    await change(a, () => []);
    await links.run();
    whatsapp.silent = [];
    await change(a, () => ['VIP']);
    later(1000);
    await links.run();
    whatsapp.lists.get(label)!.chats.delete(a);
    event('remove', a, label);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
  });

  it('keeps the disabled link when the label disappears before a deletion', async () => {
    const { tag, label } = await linked([a]);
    whatsapp.lists.delete(label);
    expect(await links.remove(tag, true)).toMatchObject({ isLabelLeft: true });
    whatsapp.add('VIP', [a], label);
    await reopen(0);
    await settle();
    expect(await customTagService.list()).toEqual([]);
    expect(await linkOf(tag.id!)).toEqual({ on: false, labelId: label, name: 'VIP' });
  });

  it.each([true, false])('reconciles a timed out creation without another create, same people: %s', async same => {
    const tag = await customTagService.create({ name: 'Café' });
    await change(a, () => ['Café']);
    whatsapp.silent = ['CREATE_LIST'];
    await expect(links.setLinked(tag, true)).rejects.toMatchObject({ problem: 'notReady' });
    expect(whatsapp.requests.at(-1)!.type).toBe('GET_LISTS');
    whatsapp.silent = [];
    await reopen(0);
    await expect(links.setLinked(tag, true)).rejects.toMatchObject({ problem: 'notReady' });
    const label = whatsapp.add('Cafe\u0301', [same ? a : b]);
    await links.setLinked(tag, true);
    expect(whatsapp.writes().map(r => r.type)).toEqual(['CREATE_LIST']);
    if (same) expect(await linkOf(tag.id!)).toMatchObject({ on: true, labelId: label });
    else expect(links.getView().links[tag.id!].twin).toMatchObject({ here: 1, there: 1, both: 0 });
  });

  it.each(['off', 'mark', 'label', 'interrupted'])('checks the link between batches and saves only confirmed chats: %s', async kind => {
    const { tag, label } = await linked([a]);
    for (let n = 0; n < 53; n++) {
      const id = `m${n}@c.us`;
      whatsapp.chats.add(id);
      await person(id, ['VIP']);
    }
    invalidateContactCache();
    const former = await linkOf(tag.id!);
    whatsapp.before = async type => {
      if (type !== 'CHANGE_LIST') return;
      if (kind === 'interrupted') {
        if (whatsapp.writes().length === 2) whatsapp.silent = [type];
      } else {
        const change = kind === 'off' ? { on: false } : kind === 'label' ? { labelId: 'other' } : { mark: 'new' };
        await db.settings.update(`tagLink:${number}:${tag.id}`, { value: { ...former, ...change } });
      }
    };
    await links.run();
    expect(whatsapp.writes()).toHaveLength(kind === 'interrupted' ? 2 : 1);
    expect(whatsapp.members(label)).toHaveLength(51);
    expect((await saved(tag)).members).toEqual(kind === 'interrupted' ? whatsapp.members(label) : [a]);
    expect(whatsapp.writes()[0].payload.expectedNumber).toBe(number);
  });

  it('keeps each pair of chats together and confirms only complete pairs', async () => {
    const ids = Array.from({ length: 26 }, (_, n) => `p${n}@c.us`);
    const pair = (id: string) => [id, id.replace('@c.us', '@lid')];
    for (const id of ids) {
      await person(id);
      const [, lid] = pair(id);
      whatsapp.linked[id] = lid;
      whatsapp.linked[lid] = id;
      pair(id).forEach(chat => whatsapp.chats.add(chat));
    }
    invalidateContactCache();
    const label = whatsapp.add('VIP', [a, ...ids.flatMap(pair)]);
    await links.run();
    const tag = await tagOf('VIP');
    links.start(cloud);
    for (const id of ids) await change(id, () => []);
    let partial = '';
    whatsapp.before = type => {
      if (type === 'CHANGE_LIST' && whatsapp.writes().length === 2) partial = whatsapp.requests.at(-1)!.payload.remove.at(-1);
    };
    vi.mocked(whatsappService.request).mockImplementation(async (type, payload) => {
      const response = await whatsapp.request(type, payload);
      if (type === 'CHANGE_LIST' && partial) {
        whatsapp.lists.get(label)!.chats.add(partial);
        response.changed = response.changed.filter((id: string) => id !== partial);
      }
      return response;
    });
    await links.run();
    const parts = whatsapp.writes().map(r => r.payload.remove);
    expect(parts.map(ids => ids.length)).toEqual([50, 2]);
    expect(parts[1][0].split('@')[0]).toBe(partial.split('@')[0]);
    expect((await saved(tag)).members).toEqual([a, partial.replace('@lid', '@c.us')].sort());
    expect(links.getView().links[tag.id!].isRefused).toBe(true);
  });
});

it('asks if the last chat was deleted or its previous linked ID is no longer listed', async () => {
  whatsapp.linked = { [a]: 'a@lid', 'a@lid': a };
  whatsapp.chats.add('a@lid');
  const { tag, label } = await linked([a, b, c]);
  later(1000);
  for (const id of ['a@lid', b]) {
    whatsapp.chats.delete(id);
    whatsapp.removedChats[id] = Date.now();
  }
  whatsapp.linked = {};
  whatsapp.lists.get(label)!.chats = new Set([c]);
  await settle();
  expect(await tagged('VIP')).toEqual([a, b, c]);
  expect(links.getView().links[tag.id!].removed).toEqual([a]);
  whatsapp.chats.add(b);
  await settle();
  expect(links.getView().links[tag.id!].removed.sort()).toEqual([a, b]);
});

it('checks the cloud before deleting the tag together with its label', async () => {
  const { tag, label } = await linked([a]);
  cloud.read.mockResolvedValue(false);
  await expect(links.remove(tag, true)).rejects.toMatchObject({ problem: 'notSaved' });
  expect(await linkOf(tag.id!)).toMatchObject({ on: true, labelId: label });
  expect(await tagged('VIP')).toEqual([a]);
  expect(whatsapp.writes()).toEqual([]);
});

it('recovers a creation already visible when the reply is lost and asks before joining different people', async () => {
  const tag = await customTagService.create({ name: 'VIP' });
  await change(a, () => ['VIP']);
  whatsapp.silent = ['CREATE_LIST'];
  whatsapp.before = type => { if (type === 'CREATE_LIST') whatsapp.add('VIP', [b]); };
  await links.setLinked(tag, true);
  expect(links.getView().links[tag.id!].twin).toMatchObject({ here: 1, there: 1, both: 0 });
  expect(await linkOf(tag.id!)).toBeUndefined();
  await links.setLinked(tag, true, true);
  expect(whatsapp.writes().map(r => r.type)).toEqual(['CREATE_LIST', 'CHANGE_LIST']);
  expect(whatsapp.members('1')).toEqual([a, b]);
});

it('stops a large change when the WhatsApp number changes after the first part', async () => {
  const { label } = await linked([a]);
  for (let n = 0; n < 51; n++) {
    const id = `p${n}@c.us`;
    whatsapp.chats.add(id);
    await person(id, ['VIP']);
  }
  invalidateContactCache();
  whatsapp.before = type => { if (type === 'CHANGE_LIST') setOpenNumber('other@c.us'); };
  await links.run();
  expect(whatsapp.writes()).toHaveLength(1);
  expect(whatsapp.writes()[0].payload.expectedNumber).toBe(number);
  expect(whatsapp.members(label)).toHaveLength(51);
});

it('releases a pending creation after a background read finds the label', async () => {
  const tag = await customTagService.create({ name: 'VIP' });
  whatsapp.silent = ['CREATE_LIST'];
  await expect(links.setLinked(tag, true)).rejects.toMatchObject({ problem: 'notReady' });
  whatsapp.silent = [];
  const label = whatsapp.add('VIP', [a]);
  await links.run();
  expect(await linkOf(tag.id!)).toMatchObject({ on: true, labelId: label });
  whatsapp.lists.delete(label);
  await settle();
  expect(await linkOf(tag.id!)).toEqual({ on: false });
  await links.setLinked(tag, true);
  expect(whatsapp.lists.size).toBe(1);
  expect(whatsapp.members('2')).toEqual([a]);
});

it('never applies a change when the link is switched off during cloud recovery', async () => {
  const { tag, label } = await linked([a]);
  links.start(cloud);
  cloud.isRead = vi.fn(async () => false);
  await change(b, () => ['VIP']);
  await links.run();
  for (let i = 0; i < 3; i++) {
    later(3000);
    await (links as any).follow('unread', 'probe');
  }
  expect(cloud.isRead).toHaveBeenCalledOnce();
  cloud.isRead = async () => true;
  cloud.read.mockImplementationOnce(async () => {
    await db.settings.update(`tagLink:${number}:${tag.id}`, { value: { on: false, labelId: label } });
    return true;
  });
  later(6000);
  await (links as any).follow('unread', 'probe');
  expect(links.getView().links[tag.id!]?.on).toBeFalsy();
  expect(whatsapp.writes()).toEqual([]);
  expect(whatsapp.members(label)).toEqual([a]);
});

it('remembers a deleted carrier even while the other chat still has the label', async () => {
  const lid = 'a@lid';
  whatsapp.linked = { [a]: lid, [lid]: a };
  whatsapp.chats.add(lid);
  const label = whatsapp.add('VIP', [a, lid, b]);
  await links.run();
  const tag = await tagOf('VIP');
  later(1000);
  whatsapp.removedChats[lid] = Date.now();
  whatsapp.chats.delete(lid);
  later(1000);
  await links.run();
  whatsapp.lists.get(label)!.chats.delete(a);
  event('remove', a, label);
  await settle();
  expect(await tagged('VIP')).toEqual([a, b]);
  expect(links.getView().links[tag.id!].removed).toEqual([a]);
});

describe('reconciling observations and unfinished writes', () => {
  const saved = (id: string) => dbUtils.getSetting(`tagLinkState:${id}`, null);
  const unreadable = (label: string) => {
    vi.mocked(whatsappService.request).mockImplementation(async (type, payload) => {
      const answer = await whatsapp.request(type, payload);
      if (type === 'GET_LISTS') Object.assign(answer.lists.find((item: any) => item.id === label), { unreadable: true, chats: [] });
      return answer;
    });
  };

  it.each(['quick readings', 'restored before removal', 'deleted during work'])('uses the observation time after a slow write: %s', async scenario => {
    await linked([c], 'First');
    const { label, tag } = await linked([a, b]);
    const members = whatsapp.lists.get(label)!.chats;
    const deleted = scenario === 'deleted during work';
    if (!deleted) {
      members.delete(a);
      await links.run();
    }
    later(scenario === 'restored before removal' ? 31_000 : 1000);
    await change(c, tags => tags.filter(t => t !== 'First'));
    await change(people[3], () => ['First']);
    whatsapp.before = type => {
      if (type !== 'CHANGE_LIST') return;
      if (deleted) {
        whatsapp.removedChats[a] = Date.now() + 500;
        members.delete(a);
      }
      if (scenario === 'restored before removal') members.add(a);
      later(31_000);
    };
    await links.run();
    expect(whatsapp.writes().some(r => r.type === 'CHANGE_LIST')).toBe(true);
    if (deleted) {
      await settle();
      expect(links.getView().links[tag.id!].removed).toEqual([a]);
    }
    expect(await tagged('VIP')).toEqual([a, b]);
  });

  it.each(['add', 'remove'])('checks the link before every contact change: %s', async kind => {
    const { label, tag } = await linked(kind === 'add' ? [c] : [a, b, c]);
    whatsapp.lists.get(label)!.chats = new Set(kind === 'add' ? [a, b, c] : [c]);
    const update = contactService.updateCustomData;
    const edit = vi.spyOn(contactService, 'updateCustomData').mockImplementation(async (...args) => {
      await update.apply(contactService, args);
      await db.settings.update(`tagLink:${number}:${tag.id}`, { value: { on: false, labelId: label } });
    });
    await settle();
    expect(edit).toHaveBeenCalledOnce();
  });

  it.each(['cloud failure', 'manual', 'failed read'])('a gap restarts the observation interval: %s', async kind => {
    const { label, tag } = await linked([a, b]);
    whatsapp.lists.get(label)!.chats.delete(a);
    await links.run();
    later(20_000);
    if (kind === 'failed read') whatsapp.isLoaded = false;
    else unreadable(label);
    if (kind === 'cloud failure') {
      whatsapp.add('Another', [c]);
      cloud.read.mockResolvedValueOnce(false);
      await links.run();
    } else if (kind === 'manual') {
      await expect(links.setLinked(tag, true)).rejects.toMatchObject({ problem: 'notReady' });
    } else await links.run();
    whatsapp.isLoaded = true;
    vi.mocked(whatsappService.request).mockImplementation(whatsapp.request);
    later(16_000);
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b]);
    later(30_000);
    await links.run();
    expect(await tagged('VIP')).toEqual([b]);
  });

  it('records an outstanding removal before dispatch and recognises it after restart', async () => {
    const { tag, label } = await linked([a, b]);
    links.start(cloud);
    await change(a, () => []);
    let pending;
    whatsapp.before = async type => {
      if (type === 'CHANGE_LIST') {
        pending = (await saved(tag.id!))?.pending;
        await change(a, () => ['VIP']);
        setOpenNumber('other@c.us');
      }
    };
    whatsapp.silent = ['CHANGE_LIST'];
    await links.run();
    links.stop();
    expect(pending).toEqual({ [a]: false });
    whatsapp.before = () => {};
    whatsapp.silent = [];
    setOpenNumber(number);
    await reopen(0);
    await links.run();
    whatsapp.lists.get(label)!.chats.delete(a);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
  });

  it('retains the deleted tag link when the label disappears briefly after deletion', async () => {
    const { tag, label } = await linked([a, b]);
    await links.remove(tag, true);
    await reopen(0);
    await links.run();
    later(5000);
    whatsapp.add('VIP', [a, b], label);
    await settle();
    expect(await linkOf(tag.id!)).toMatchObject({ on: false, labelId: label });
    expect(await customTagService.list()).toEqual([]);
    expect(await tagged('VIP')).toEqual([]);
  });

  it('waits twice for remote removals but applies an explicit local removal immediately', async () => {
    const { label } = await linked([a, b, c]);
    await change(a, () => []);
    await links.run();
    expect(whatsapp.writes()).toEqual([]);
    later(5000);
    await change(a, () => ['VIP']);
    await links.run();
    await change(a, () => []);
    await links.run();
    later(29_999);
    await links.run();
    expect(whatsapp.writes()).toEqual([]);
    later(1);
    await links.run();
    expect(whatsapp.members(label)).toEqual([b, c]);
    links.start(cloud);
    await change(b, () => []);
    await links.run();
    expect(whatsapp.members(label)).toEqual([c]);
  });

  it('does not undo a newer rename when the old one arrives late', async () => {
    const { tag, label } = await linked([a, b]);
    await links.rename(tag, 'Gold');
    whatsapp.silent = ['RENAME_LIST'];
    await links.run();
    await links.rename(await tagOf('Gold'), 'VIP');
    await reopen(0);
    await links.run();
    whatsapp.silent = [];
    whatsapp.lists.get(label)!.name = 'Gold';
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(whatsapp.lists.get(label)!.name).toBe('VIP');
  });

  it('keeps later switches on after a timeout', async () => {
    await linked([a], 'First');
    const { tag } = await linked([a], 'Second');
    const view = links.getView().links[tag.id!];
    whatsapp.silent = ['CHANGE_LIST'];
    await change(b, () => ['First']);
    await links.run();
    expect(links.getView().links[tag.id!]).toEqual(view);
  });

  it('checks the cloud before asking a mass removal question', async () => {
    const { tag, label } = await linked([a, b, c]);
    whatsapp.lists.get(label)!.chats.clear();
    cloud.read.mockImplementationOnce(async () => {
      for (const id of [a, b, c]) await change(id, () => []);
      return true;
    });
    await links.run();
    expect(links.getView().links[tag.id!].removed).toEqual([]);
    expect((await saved(tag.id!)).asked).toBeUndefined();
  });

  it.each([true, false])('keeps a decision for the only linked chat until it comes back, restart: %s', async restart => {
    const lid = 'a@lid';
    whatsapp.chats.delete(a);
    whatsapp.chats.add(lid);
    const ids = { [a]: lid, [lid]: a };
    whatsapp.linked = ids;
    const label = whatsapp.add('VIP', [lid, b]);
    await links.run();
    const tag = await tagOf('VIP');
    later(10);
    whatsapp.removedChats[lid] = Date.now();
    whatsapp.lists.get(label)!.chats.delete(lid);
    await settle();
    whatsapp.chats.delete(lid);
    whatsapp.linked = {};
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
    await links.undo(tag.id!, 'removed');
    if (restart) await reopen(0);
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([]);
    whatsapp.linked = ids;
    whatsapp.chats.add(lid);
    await settle();
    expect(whatsapp.members(label)).toEqual([lid, b].sort());
    expect(links.getView().links[tag.id!].removed).toEqual([]);
    expect(whatsapp.writes()).toHaveLength(1);
  });

  it('does not ask again after an answer for a missing phone chat', async () => {
    const { label, tag } = await linked([a, b]);
    later(100);
    whatsapp.removedChats[a] = Date.now();
    whatsapp.lists.get(label)!.chats.delete(a);
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
    whatsapp.chats.delete(a);
    await settle();
    await links.undo(tag.id!, 'removed');
    await reopen(0);
    whatsapp.chats.add(a);
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([]);
    expect(whatsapp.members(label)).toEqual([a, b]);
  });

  it('shows a saved question on the first reading after another restart', async () => {
    const { tag } = await linked([a]);
    await change(b, () => ['VIP']);
    await reopen(0);
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([b]);
    await reopen(0);
    await links.run();
    expect(links.getView().links[tag.id!].removed).toEqual([b]);
  });

  it('shows the current switch when the former twin is now linked but unreadable', async () => {
    const tag = await customTagService.create({ name: 'VIP' });
    await change(a, () => ['VIP']);
    const label = whatsapp.add('VIP', [b]);
    await links.run();
    expect(links.getView().links[tag.id!].twin).toBeDefined();
    await db.settings.put({ key: `tagLink:${number}:${tag.id}`, value: { on: true, labelId: label } } as any);
    unreadable(label);
    await links.run();
    expect(links.getView().links[tag.id!].on).toBe(true);
    expect(links.getView().links[tag.id!].twin).toBeUndefined();
  });

  it('allows one retry after ten minutes and two complete readings thirty seconds apart', async () => {
    const tag = await customTagService.create({ name: 'VIP' });
    whatsapp.silent = ['CREATE_LIST'];
    await expect(links.setLinked(tag, true)).rejects.toMatchObject({ problem: 'notReady' });
    whatsapp.silent = [];
    later(599_999);
    await reopen(0);
    await expect(links.setLinked(tag, true)).rejects.toMatchObject({ problem: 'notReady' });
    later(1);
    await expect(links.setLinked(tag, true)).rejects.toMatchObject({ problem: 'notReady' });
    later(29_999);
    await expect(links.setLinked(tag, true)).rejects.toMatchObject({ problem: 'notReady' });
    expect(whatsapp.writes()).toHaveLength(1);
    later(1);
    await links.setLinked(tag, true);
    expect(whatsapp.writes()).toHaveLength(2);
    expect(whatsapp.lists.size).toBe(1);
  });

  it('clears the creation note when stopped before sending', async () => {
    const tag = await customTagService.create({ name: 'VIP' });
    const settings = getCurrentDatabase().settings;
    const put = settings.put.bind(settings);
    vi.spyOn(settings, 'put').mockImplementation(async row => {
      const result = await put(row);
      if (row.key.startsWith('tagLinkState:create:')) setCover('CONNECTING');
      return result;
    });
    await expect(links.setLinked(tag, true)).rejects.toThrow();
    setCover(null);
    expect(whatsapp.writes()).toEqual([]);
    expect(await db.settings.where('key').startsWith('tagLinkState:create:').count()).toBe(0);
  });
});

it('keeps a confirmed choice to remove a label if the first attempt times out', async () => {
  const { tag, label } = await linked([a, b]);
  await change(a, () => []);
  await reopen(0);
  await settle();
  expect(links.getView().links[tag.id!].untagged).toEqual([a]);
  whatsapp.silent = ['CHANGE_LIST'];
  await links.apply(tag.id!, 'untagged', [a]);
  await reopen(0);
  whatsapp.silent = [];
  await settle();
  expect(links.getView().links[tag.id!].untagged).toEqual([]);
  expect(whatsapp.members(label)).toEqual([b]);
});

it('does not remove a label if a contact regained its tag during another write', async () => {
  await linked([c], 'First');
  const { label } = await linked([a, b]);
  await change(a, () => []);
  await links.run();
  later(31_000);
  await change(people[3], () => ['First']);
  whatsapp.before = async type => {
    if (type === 'CHANGE_LIST' && whatsapp.requests.at(-1)!.payload.listId !== label) await change(a, () => ['VIP']);
  };
  await links.run();
  expect(whatsapp.members(label)).toEqual([a, b]);
  expect(whatsapp.writes().some(r => r.payload.listId === label)).toBe(false);
});

it('ignores exact removal details from another page or number', async () => {
  const { label, tag } = await linked([a]);
  whatsapp.lists.get(label)!.chats.clear();
  for (const details of [{ number: 'other', page: whatsapp.page }, { number, page: 'old' }]) {
    (links as any).onLabelEvent({ payload: { type: 'remove', chatId: a, labelIds: [label], ...details } });
  }
  await settle();
  expect(links.getView().links[tag.id!].removed).toEqual([a]);
  expect(await tagged('VIP')).toEqual([a]);
});

describe('checking each tag change at the time of the write', () => {
  const state = (tag: any) => dbUtils.getSetting(`tagLinkState:${tag.id}`, null);
  it.each(['waiting', 'answered', 'in flight'])('keeps the decision while a labelled chat is missing: %s', async stage => {
    const { tag, label } = await linked([a, b]);
    await change(a, () => []);
    await reopen(0);
    await settle();
    expect(links.getView().links[tag.id!].untagged).toEqual([a]);
    if (stage === 'in flight') {
      whatsapp.silent = ['CHANGE_LIST'];
      await links.apply(tag.id!, 'untagged', [a]);
    }
    whatsapp.chats.delete(a);
    if (stage === 'answered') await links.apply(tag.id!, 'untagged', [a]);
    await reopen(0);
    await settle();
    if (stage === 'waiting') {
      expect(links.getView().links[tag.id!].untagged).toEqual([a]);
      expect((await state(tag)).asked).toEqual([a]);
    } else expect((await state(tag)).answers?.[a]).toBe('unlabel');
    if (stage === 'in flight') expect((await state(tag)).pending?.[a]).toBe(false);
    whatsapp.silent = [];
    whatsapp.chats.add(a);
    await settle();
    expect(await tagged('VIP')).toEqual([b]);
    expect(whatsapp.members(label)).toEqual(stage === 'waiting' ? [a, b] : [b]);
  });

  it('shows the saved missing chat question after the page reloads', async () => {
    const { tag, label } = await linked([a, b]);
    whatsapp.removedChats[a] = Date.now() + 1;
    whatsapp.lists.get(label)!.chats.delete(a);
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
    whatsapp.chats.delete(a);
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
    whatsapp.removedChats = {};
    whatsapp.page = 'reloaded';
    await reopen(0);
    await links.run();
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
  });

  it.each(['final label read', 'contact write'])('preserves a second tag added during the %s', async moment => {
    const { label } = await linked([a, b]);
    await customTagService.create({ name: 'Blue' });
    whatsapp.lists.get(label)!.chats.delete(a);
    await links.run();
    later(31_000);
    const blue = async () => {
      await db.contacts.update(a, { 'customData.customTags': ['VIP', 'Blue'] } as any);
      invalidateContactCache();
    };
    let reads = 0;
    if (moment === 'final label read') whatsapp.before = async type => { if (type === 'GET_LISTS' && ++reads === 3) await blue(); };
    else {
      const update = contactService.updateCustomData;
      vi.spyOn(contactService, 'updateCustomData').mockImplementationOnce(async (...args) => {
        await blue();
        return update.apply(contactService, args);
      });
    }
    await links.run();
    await settle();
    expect(await tagged('Blue')).toEqual([a]);
    expect(await tagged('VIP')).toEqual([b]);
  });

  it('does not record a deleted contact as a confirmed member', async () => {
    const { tag, label } = await linked([a]);
    whatsapp.lists.get(label)!.chats.add(b);
    const update = contactService.updateCustomData;
    vi.spyOn(contactService, 'updateCustomData').mockImplementationOnce(async (...args) => {
      await db.contacts.delete(b);
      invalidateContactCache();
      return update.apply(contactService, args);
    });
    await links.run();
    expect((await state(tag)).members).toEqual([a]);
    expect(await contactService.get(b)).toBeNull();
  });

  it('skips a label addition withdrawn during the first batch', async () => {
    const { label } = await linked([a]);
    const ids = Array.from({ length: 51 }, (_, n) => `p${100 + n}@c.us`);
    for (const id of ids) { await person(id, ['VIP']); whatsapp.chats.add(id); }
    invalidateContactCache();
    whatsapp.before = async type => {
      if (type === 'CHANGE_LIST' && whatsapp.writes().length === 1) await change(ids[50], () => []);
    };
    await links.run();
    expect(whatsapp.members(label)).toEqual([a, ...ids.slice(0, 50)]);
    expect(whatsapp.writes()).toHaveLength(1);
  });

  it('skips a tag addition withdrawn in WhatsApp during another write', async () => {
    await linked([a], 'First');
    const { tag, label } = await linked([a], 'Second');
    await change(b, () => ['First']);
    whatsapp.lists.get(label)!.chats.add(c);
    whatsapp.before = type => { if (type === 'CHANGE_LIST') whatsapp.lists.get(label)!.chats.delete(c); };
    await links.run();
    expect(await tagged('Second')).toEqual([a]);
    expect((await state(tag)).members).toEqual([a]);
  });

  it('checks that a removed tag is still absent after the last WhatsApp read', async () => {
    const { label } = await linked([a, b]);
    links.start(cloud);
    await change(a, () => []);
    let count = 0;
    whatsapp.before = async type => {
      if (type === 'GET_LISTS' && ++count === 3) await change(a, () => ['VIP']);
    };
    await links.run();
    expect(count).toBeGreaterThanOrEqual(3);
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(whatsapp.writes()).toEqual([]);
  });

  it('stops the second batch as soon as the local switch goes off', async () => {
    const { tag } = await linked([a]);
    for (let i = 0; i < 51; i++) { const id = `q${i}@c.us`; await person(id, ['VIP']); whatsapp.chats.add(id); }
    invalidateContactCache();
    let off: Promise<void> | undefined;
    whatsapp.before = type => { if (type === 'CHANGE_LIST') off ??= links.setLinked(tag, false); };
    await links.run();
    await off;
    expect(whatsapp.writes()).toHaveLength(1);
    expect(await linkOf(tag.id!)).toMatchObject({ on: false });
  });

  it('finishes the local rename after unlinking', async () => {
    const { tag, label } = await linked([a, b, c]);
    whatsapp.lists.get(label)!.name = 'Gold';
    const update = contactService.updateCustomData;
    vi.spyOn(contactService, 'updateCustomData').mockImplementationOnce(async (...args) => {
      await update.apply(contactService, args);
      await db.settings.update(`tagLink:${number}:${tag.id}`, { value: { on: false, name: 'Gold', labelId: label } });
    });
    await links.run();
    expect(await tagged('Gold')).toEqual([a, b, c]);
    await reopen(0);
    await settle();
    expect(await tagged('Gold')).toEqual([a, b, c]);
    expect(await tagged('VIP')).toEqual([]);
    expect((await customTagService.get(tag.id!))!.name).toBe('Gold');
    expect((await linkOf(tag.id!)).on).toBe(false);
    expect(whatsapp.writes()).toEqual([]);
  });

  it('stops deletion if the cloud changed the tag name', async () => {
    const { tag, label } = await linked([a]);
    cloud.read.mockImplementationOnce(async () => {
      await db.customTags.update(tag.id!, { name: 'Gold' });
      await change(a, () => ['Gold']);
      return true;
    });
    await expect(links.remove(tag, true)).rejects.toMatchObject({ problem: 'renamed' });
    expect((await customTagService.get(tag.id!))!.name).toBe('Gold');
    expect(await tagged('Gold')).toEqual([a]);
    expect(whatsapp.members(label)).toEqual([a]);
  });

  it('backs off a stalled rename without delaying the next tag on restart', async () => {
    const { tag } = await linked([a], 'First');
    const second = await linked([a], 'Second');
    await links.rename(tag, 'New');
    await reopen(0);
    whatsapp.silent = ['RENAME_LIST'];
    whatsapp.lists.get(second.label)!.chats.add(c);
    await links.run();
    expect(links.getView().links[second.tag.id!].on).toBe(true);
    expect(await tagged('Second')).toEqual([a, c]);
    for (const delay of [15_000, 30_000, 60_000]) {
      const count = whatsapp.writes().length;
      later(delay - 1);
      await links.run();
      expect(whatsapp.writes()).toHaveLength(count);
      expect(links.getView().links[tag.id!].isPending).toBe(true);
      later(1);
      await links.run();
      expect(whatsapp.writes()).toHaveLength(count + 1);
    }
  });

  it('keeps a pending warning and isolates a stalled membership change', async () => {
    const first = await linked([a], 'One');
    const second = await linked([a], 'Two');
    whatsapp.silent = ['CHANGE_LIST'];
    await change(b, () => ['One']);
    whatsapp.lists.get(second.label)!.chats.add(c);
    await links.run();
    expect(await tagged('Two')).toEqual([a, c]);
    for (const ms of [15_000, 30_000, 60_000, 1000]) { later(ms); await links.run(); }
    expect(links.getView().links[first.tag.id!].isPending).toBe(true);
    expect((await state(first.tag)).pending[b]).toBe(true);
  });

  it('keeps the failed final read visible', async () => {
    const { label } = await linked([a, b]);
    whatsapp.lists.get(label)!.chats.delete(a);
    await links.run();
    later(31_000);
    let count = 0;
    whatsapp.before = type => { if (type === 'GET_LISTS' && ++count === 3) whatsapp.isLoaded = false; };
    await links.run();
    expect(links.getView().isKnown).toBe(false);
    expect(await tagged('VIP')).toEqual([a, b]);
  });

  it('does not clear a timed out creation for a briefly visible twin', async () => {
    const tag = await customTagService.create({ name: 'VIP' });
    await change(a, () => ['VIP']);
    whatsapp.silent = ['CREATE_LIST'];
    await expect(links.setLinked(tag, true)).rejects.toThrow();
    whatsapp.silent = [];
    const label = whatsapp.add('VIP', [b]);
    await links.setLinked(tag, true);
    expect(links.getView().links[tag.id!].twin).toBeDefined();
    await links.run();
    whatsapp.lists.delete(label);
    later(5000);
    await expect(links.setLinked(tag, true)).rejects.toMatchObject({ creationPending: true });
    expect(whatsapp.writes()).toHaveLength(1);
  });

  it('never carries an expiry observation to a database opened mid-read', async () => {
    const key = `tagLinkState:create:${number}:VIP`;
    await dbUtils.setSetting(key, { at: Date.now() - 700_000 });
    const current = getCurrentDatabase();
    const read = current.settings.toArray.bind(current.settings);
    vi.spyOn(current.settings, 'toArray').mockImplementationOnce(async () => {
      const rows = await read();
      switchUserDatabase('tag-links-2');
      invalidateContactCache();
      return rows;
    });
    try {
      await links.run();
      expect(await db.settings.get(key)).toBeUndefined();
    } finally {
      await db.settings.delete(key);
      switchUserDatabase('tag-links');
      invalidateContactCache();
    }
  });

  it('needs removal reports for both linked chats that carried the last label', async () => {
    whatsapp.chats.add('a@lid');
    whatsapp.linked = { [a]: 'a@lid', 'a@lid': a };
    const label = whatsapp.add('VIP', [a, 'a@lid']);
    await links.run();
    whatsapp.lists.get(label)!.chats.clear();
    event('remove', a, label);
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(links.getView().links[(await tagOf('VIP')).id!].removed).toEqual([a]);
  });
});

it('asks before undoing an unconfirmed addition after a rename', async () => {
  const { label, tag } = await linked([a, b]);
  links.start(cloud);
  whatsapp.lists.get(label)!.chats.delete(a);
  await change(a, () => []);
  await change(a, () => ['VIP']);
  whatsapp.silent = ['CHANGE_LIST'];
  await links.run();
  expect((await db.settings.get(`tagLinkState:${tag.id}`))?.value.pending[a]).toBe(true);
  whatsapp.silent = [];
  later(31_000);
  await links.rename(tag, 'Gold');
  await settle();
  expect(await tagged('Gold')).toEqual([a, b]);
  expect(whatsapp.members(label)).toEqual([b]);
  expect(links.getView().links[tag.id!].removed).toEqual([a]);
});

it.each(['tag', 'untag', 'label', 'unlabel'])('waits for the pending chat before an automatic %s', async action => {
  const adding = action === 'untag' || action === 'unlabel';
  const other = 'a@lid';
  whatsapp.chats.add(other);
  whatsapp.linked = { [a]: other, [other]: a };
  const { tag, label } = await linked([b]);
  const chats = whatsapp.lists.get(label)!.chats;
  links.start(cloud);
  if (!adding) {
    chats.add(a);
    await change(a, () => ['VIP']);
  }
  await change(a, () => adding ? ['VIP'] : []);
  whatsapp.silent = ['CHANGE_LIST'];
  await links.run();
  links.stop();
  const state = async () => (await db.settings.get(`tagLinkState:${tag.id}`))!.value;
  expect((await state()).pending[a]).toBe(adding);
  whatsapp.silent = [];
  whatsapp.requests = [];
  whatsapp.chats.delete(a);
  chats.delete(a);
  if (adding) chats.add(other);
  await reopen(0);
  await links.run();
  expect((await state()).pending[a]).toBe(adding);

  // Only the other chat can be read when one side changes again.
  if (action === 'tag') chats.add(other);
  else if (action === 'untag') chats.delete(other);
  else await change(a, () => adding ? [] : ['VIP']);
  later(31_000);
  await settle();
  expect(await tagged('VIP')).toEqual(action === 'untag' || action === 'label' ? [a, b] : [b]);
  expect(whatsapp.writes()).toEqual([]);
  expect((await state()).pending[a]).toBe(adding);
});

it('waits for the chat that carried a pending removal even when its linked chat remains', async () => {
  const lid = 'a@lid';
  whatsapp.chats.add(lid);
  whatsapp.linked = { [a]: lid, [lid]: a };
  const label = whatsapp.add('VIP', [lid, b]);
  await links.run();
  const tag = await tagOf('VIP');
  await change(a, () => []);
  await reopen(0);
  await settle();
  expect(links.getView().links[tag.id!].untagged).toEqual([a]);
  whatsapp.chats.delete(lid);
  await links.apply(tag.id!, 'untagged', [a]);
  await reopen(0);
  await settle();
  whatsapp.chats.add(lid);
  await settle();
  expect(whatsapp.members(label)).toEqual([b]);
  expect(await tagged('VIP')).toEqual([b]);
});

it('does not remove a tag when the linked chat gains the label during the final read', async () => {
  const lid = 'a@lid';
  whatsapp.linked = { [a]: lid, [lid]: a };
  const { label } = await linked([a, b]);
  const chats = whatsapp.lists.get(label)!.chats;
  chats.delete(a);
  await links.run();
  later(31_000);
  let reads = 0;
  whatsapp.before = type => {
    if (type === 'GET_LISTS' && ++reads === 3) {
      whatsapp.chats.add(lid);
      chats.add(lid);
    }
  };
  await links.run();
  expect(await tagged('VIP')).toEqual([a, b]);
});

it('queues the exact before and after tags of the contact transaction', async () => {
  const { label } = await linked([a, b]);
  await db.syncQueue.clear();
  vi.spyOn(authService, 'getState').mockReturnValue({
    ...authService.getState(), userId: 1, userAuth: { tenant: { id: 10 } },
  } as any);
  whatsapp.lists.get(label)!.chats.delete(a);
  const update = contactService.updateCustomData;
  vi.spyOn(contactService, 'updateCustomData').mockImplementationOnce(async (...args) => {
    await db.contacts.update(a, { 'customData.customTags': ['VIP', 'Blue'] } as any);
    return update.apply(contactService, args);
  });
  await settle();
  const item = (await db.syncQueue.toArray()).find(row => row.entityId === a);
  expect(item?.payload).toMatchObject({ former: { customTags: ['VIP', 'Blue'] }, payload: { customTags: ['Blue'] } });
});

it('keeps the pending indicator after the change limit is reached', async () => {
  const { tag } = await linked([a]);
  whatsapp.isDeaf = true;
  await change(b, () => ['VIP']);
  for (let i = 0; i < 5; i++) await links.run();
  expect(whatsapp.writes()).toHaveLength(3);
  expect(links.getView().links[tag.id!].isPending).toBe(true);
});

it('continues an unrelated WhatsApp write when another membership request times out', async () => {
  const first = await linked([a], 'One');
  const second = await linked([a], 'Two');
  await change(b, () => ['One']);
  await change(c, () => ['Two']);
  whatsapp.before = type => {
    if (type === 'CHANGE_LIST') whatsapp.silent = whatsapp.requests.at(-1)!.payload.listId === first.label ? [type] : [];
  };
  await links.run();
  expect(whatsapp.members(second.label)).toEqual([a, c]);
  expect(links.getView().links[first.tag.id!].isPending).toBe(true);
});

it('does not attach an old tag name when the tag changes during the final page read', async () => {
  const { label, tag } = await linked([a]);
  whatsapp.lists.get(label)!.chats.add(b);
  let reads = 0;
  whatsapp.before = async type => {
    if (type === 'GET_LISTS' && ++reads === 3) await db.customTags.update(tag.id!, { name: 'Gold' });
  };
  await links.run();
  expect(await tagged('VIP')).toEqual([a]);
  expect((await dbUtils.getSetting(`tagLinkState:${tag.id}`, null)).members).toEqual([a]);
});

describe('final label evidence', () => {
  it.each(['empty', 'unmatched', 'deleted linked chat', 'mass removal'])('asks if the final reading shows %s', async kind => {
    const ids = kind === 'mass removal' ? people : [a, b];
    const { label, tag } = await linked(ids);
    if (kind === 'deleted linked chat') {
      whatsapp.linked = { [a]: 'a@lid', 'a@lid': a };
      whatsapp.chats.add('a@lid');
      await links.run();
    }
    const chats = whatsapp.lists.get(label)!.chats;
    chats.delete(a);
    await links.run();
    later(31_000);
    let reads = 0;
    whatsapp.before = type => {
      if (type !== 'GET_LISTS' || ++reads !== 3) return;
      if (kind === 'empty') chats.clear();
      if (kind === 'unmatched') { whatsapp.chats.add('other@lid'); chats.add('other@lid'); }
      if (kind === 'deleted linked chat') {
        whatsapp.chats.delete('a@lid');
        whatsapp.removedChats['a@lid'] = Date.now();
        whatsapp.linked = {};
      }
      if (kind === 'mass removal') for (const id of ids.slice(1, 7)) chats.delete(id);
    };
    await links.run();
    expect(reads).toBeGreaterThanOrEqual(3);
    expect(await tagged('VIP')).toEqual(ids);
    expect(links.getView().links[tag.id!].removed).toContain(a);
  });

  it('asks after the chat disappears and the page reloads before the question', async () => {
    const { label, tag } = await linked([a, b]);
    whatsapp.chats.delete(a);
    whatsapp.lists.get(label)!.chats.delete(a);
    whatsapp.removedChats[a] = Date.now();
    await links.run();
    whatsapp.page = 'new';
    whatsapp.removedChats = {};
    await links.run();
    whatsapp.chats.add(a);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(whatsapp.members(label)).toEqual([b]);
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
  });

  it('does not create while the page has no labels yet', async () => {
    const tag = await customTagService.create({ name: 'VIP' });
    whatsapp.hasLabels = false;
    await expect(links.setLinked(tag, true)).rejects.toMatchObject({ problem: 'notReady' });
    expect(whatsapp.writes()).toEqual([]);
  });

  it('uses the link received from another device even before the label is visible', async () => {
    const tag = await customTagService.create({ name: 'VIP' });
    const existing = { on: true, labelId: '77', mark: 'other', name: 'VIP' };
    cloud.read.mockImplementationOnce(async () => {
      await db.settings.put({ key: `tagLink:${number}:${tag.id}`, value: existing } as any);
      return true;
    });
    await links.setLinked(tag, true);
    expect(await linkOf(tag.id!)).toEqual(existing);
    expect(whatsapp.writes()).toEqual([]);
  });
});

describe('answers that outlast a missing chat', () => {
  it.each([false, true])('applies removal here immediately and removes a returning label, restart: %s', async restart => {
    const { tag, label } = await linked([a, b]);
    const list = whatsapp.lists.get(label)!;
    whatsapp.removedChats[a] = Date.now();
    list.chats.delete(a);
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
    whatsapp.chats.delete(a);
    list.chats.add(a);
    await settle();
    await links.apply(tag.id!, 'removed', [a]);
    expect(await tagged('VIP')).toEqual([b]);
    expect(whatsapp.writes()).toEqual([]);
    if (restart) await reopen(0);
    await settle();
    expect(await tagged('VIP')).toEqual([b]);
    whatsapp.chats.add(a);
    await settle();
    expect(list.chats.has(a)).toBe(false);
    expect(await tagged('VIP')).toEqual([b]);
    expect(whatsapp.writes()).toHaveLength(1);
    expect(links.getView().links[tag.id!].removed).toEqual([]);
  });

  it.each([false, true])('restores the local tag before the chat returns, restart: %s', async restart => {
    const { tag, label } = await linked([a, b]);
    await change(a, () => []);
    await reopen(0);
    await settle();
    whatsapp.chats.delete(a);
    whatsapp.lists.get(label)!.chats.delete(a);
    await links.undo(tag.id!, 'untagged');
    expect(await tagged('VIP')).toEqual([a, b]);
    if (restart) await reopen(0);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    whatsapp.chats.add(a);
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
  });

  it('keeps a newer manual addition instead of replaying a removal', async () => {
    const { tag, label } = await linked([a, b]);
    links.start(cloud);
    whatsapp.removedChats[a] = Date.now();
    whatsapp.lists.get(label)!.chats.delete(a);
    await settle();
    expect(links.getView().links[tag.id!].removed).toEqual([a]);
    whatsapp.chats.delete(a);
    await settle();
    await links.apply(tag.id!, 'removed', [a]);
    await change(a, () => []);
    await change(a, () => ['VIP']);
    await links.run();
    expect((await dbUtils.getSetting(`tagLinkState:${tag.id}`, null)).answers?.[a]).toBeUndefined();
    whatsapp.chats.add(a);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(whatsapp.members(label)).toEqual([a, b]);
  });
});

describe('finishing a rename by tag ID', () => {
  it.each(['another name', 'deleted', 'switched off'])('finishes a partial rename after restart: %s', async action => {
    const { label, tag } = await linked([a, b, c]);
    const other = await linked([a], 'Other');
    const list = whatsapp.lists.get(label)!;
    list.name = 'Gold';
    const update = contactService.updateCustomData;
    vi.spyOn(contactService, 'updateCustomData').mockImplementationOnce(async (...args) => {
      await update.apply(contactService, args);
      setCover('CONNECTING');
    });
    await links.run();
    setCover(null);
    expect(await tagged('Gold')).toEqual([a]);
    if (action === 'another name') list.name = 'Platinum';
    if (action === 'deleted') whatsapp.lists.delete(label);
    if (action === 'switched off') await db.settings.update(`tagLink:${number}:${tag.id}`, {
      value: { on: false, labelId: label, name: 'Gold' },
    });
    whatsapp.lists.get(other.label)!.chats.add(people[3]);
    await reopen(0);
    await settle();
    const name = action === 'another name' ? 'Platinum' : 'Gold';
    expect(await tagged('Other')).toEqual([a, people[3]]);
    expect((await customTagService.get(tag.id!))!.name).toBe(name);
    expect(await tagged(name)).toEqual([a, b, c]);
    expect(await tagged('VIP')).toEqual([]);
    expect(await db.settings.get(`tagLinkState:rename:${tag.id}`)).toBeUndefined();
  });

  it('isolates a failed rename from other tags', async () => {
    const { tag } = await linked([a, b]);
    const other = await linked([c], 'Other');
    await dbUtils.setSetting(`tagLinkState:rename:${tag.id}`, { from: 'VIP', to: 'Gold' });
    vi.spyOn(customTagService, 'rename').mockRejectedValue(new Error('Rename interrupted'));
    whatsapp.lists.get(other.label)!.chats.add(people[3]);
    await links.run();
    expect(await tagged('Other')).toEqual([c, people[3]]);
    expect(await db.settings.get(`tagLinkState:rename:${tag.id}`)).toBeDefined();
  });

  it('checks the name without a full contact read for each member', async () => {
    const { label } = await linked(people);
    whatsapp.requests = [];
    whatsapp.lists.get(label)!.name = 'Gold';
    await links.run();
    expect(await tagged('Gold')).toEqual(people);
    expect(whatsapp.requests.filter(r => r.type === 'GET_LISTS' && !r.payload.revision).length).toBeLessThanOrEqual(2);
  });
});

it.each([
  [18, 6, false], [17, 6, true], [10, 5, false], [3, 3, true], [2, 2, true], [1, 1, true],
] as const)('removal threshold for %i members losing %i without events', async (size, lost, ask) => {
  const ids = Array.from({ length: size }, (_, n) => `test${100 + n}@c.us`);
  for (const id of ids) { await person(id); whatsapp.chats.add(id); }
  invalidateContactCache();
  const { label, tag } = await linked(ids);
  const removed = ids.slice(0, lost);
  for (const id of removed) whatsapp.lists.get(label)!.chats.delete(id);
  await settle();
  expect(links.getView().links[tag.id!].removed.sort()).toEqual(ask ? removed : []);
  expect(await tagged('VIP')).toEqual(ask ? ids : ids.slice(lost));
});

it('removal threshold for two members with both events', async () => {
  const { label } = await linked([a, b]);
  whatsapp.lists.get(label)!.chats.clear();
  for (const id of [a, b]) event('remove', id, label);
  await settle();
  expect(await tagged('VIP')).toEqual([]);
});

it('keeps the local name when switched off before sending', async () => {
  const { label, tag } = await linked([a, b]);
  await links.rename(tag, 'Gold');
  await links.setLinked(tag, false);
  await settle();
  expect(await tagged('Gold')).toEqual([a, b]);
  expect(whatsapp.lists.get(label)!.name).toBe('VIP');
  expect(whatsapp.writes()).toEqual([]);
});

it('finishes both earlier names under the latest local name', async () => {
  const { tag, label } = await linked([a, b, c]);
  await dbUtils.setSetting(`tagLinkState:rename:${tag.id}`, { from: 'VIP', to: 'Gold' });
  await change(a, () => ['Gold']);
  await db.customTags.update(tag.id!, { name: 'Platinum' });
  await change(b, () => ['Platinum']);
  await reopen(0);
  await settle();
  expect(await tagged('Platinum')).toEqual([a, b, c]);
  expect(whatsapp.lists.get(label)!.name).toBe('Platinum');
});

it.each(['version', 'recreated', 'deleted chat', 'new link', 'already sent', 'no cloud', 'sync disabled'])('does not replay an unsafe local edit after restart: %s', async reason => {
  vi.spyOn(syncState, 'isCloudSyncEnabled').mockResolvedValue(reason !== 'sync disabled');
  const { tag, label } = await linked([b]);
  links.start(cloud);
  await change(a, () => ['VIP']);
  if (reason === 'already sent') {
    whatsapp.silent = ['CHANGE_LIST'];
    await links.run();
    whatsapp.silent = [];
  }
  links.stop();
  later(1000);
  if (reason === 'version') await contactService.updateCustomData(a, { notes: 'Changed' } as any);
  if (reason === 'recreated') { await db.contacts.delete(a); await person(a, ['VIP']); invalidateContactCache(); }
  if (reason === 'deleted chat') whatsapp.removedChats[a] = Date.now();
  if (reason === 'new link') await db.settings.update(`tagLink:${number}:${tag.id}`, { value: { on: true, labelId: label, mark: 'new' } });
  if (reason === 'no cloud') cloud.read.mockResolvedValue(false);
  await reopen(0);
  whatsapp.requests = [];
  await settle();
  expect(whatsapp.writes()).toEqual([]);
  expect(whatsapp.members(label)).toEqual([b]);
  expect(await tagged('VIP')).toEqual([a, b]);
  if (reason !== 'no cloud') expect(links.getView().links[tag.id!].removed).toEqual([a]);
});

it('waits thirty seconds before resuming a recorded removal even days later', async () => {
  vi.spyOn(syncState, 'isCloudSyncEnabled').mockResolvedValue(true);
  const { label } = await linked([a, b]);
  links.start(cloud);
  await change(a, () => []);
  links.stop();
  await reopen(3 * 86400000);
  await links.run();
  later(29_999);
  await links.run();
  expect(whatsapp.members(label)).toEqual([a, b]);
  later(1);
  await links.run();
  expect(whatsapp.members(label)).toEqual([b]);
});

it('applies a new local name requested during an incoming rename to the whole tag', async () => {
  const { label, tag } = await linked([a, b, c]);
  whatsapp.lists.get(label)!.name = 'Gold';
  let rename;
  const update = contactService.updateCustomData;
  vi.spyOn(contactService, 'updateCustomData').mockImplementationOnce(async (...args) => {
    await update.apply(contactService, args);
    rename = links.rename(tag, 'Platinum');
  });
  await links.run();
  await rename;
  await settle();
  expect((await customTagService.get(tag.id!))!.name).toBe('Platinum');
  expect(await tagged('Platinum')).toEqual([a, b, c]);
  expect(await tagged('VIP')).toEqual([]);
  expect(await tagged('Gold')).toEqual([]);
  expect(whatsapp.lists.get(label)!.name).toBe('Platinum');
});

it('treats a label added after a chat came back without it as a new addition', async () => {
  const { label } = await linked([a, b]);
  links.start(cloud);
  await change(a, () => []);
  links.stop();
  whatsapp.chats.delete(a);
  whatsapp.lists.get(label)!.chats.delete(a);
  await reopen(0);
  whatsapp.chats.add(a);
  await settle();
  expect(await tagged('VIP')).toEqual([b]);
  whatsapp.lists.get(label)!.chats.add(a);
  await links.run();
  expect(await tagged('VIP')).toEqual([a, b]);
});

it('rolls back the contact edit if its restart record cannot be saved', async () => {
  await linked([b]);
  links.start(cloud);
  const settings = getCurrentDatabase().settings;
  const put = settings.put.bind(settings);
  vi.spyOn(settings, 'put').mockImplementation(async row => {
    if (row.key.startsWith('tagLinkState:edit:')) throw new Error('No space');
    return put(row);
  });
  await expect(change(a, () => ['VIP'])).rejects.toThrow('No space');
  expect((await db.contacts.get(a))!.customData.customTags).toEqual([]);
});

it('starts from the most recent manual edit after restart', async () => {
  vi.spyOn(syncState, 'isCloudSyncEnabled').mockResolvedValue(true);
  const { label } = await linked([a, b]);
  links.start(cloud);
  await change(a, () => []);
  await change(a, () => ['VIP']);
  await change(a, () => []);
  links.stop();
  await reopen(0);
  await settle();
  expect(whatsapp.members(label)).toEqual([b]);
  expect(whatsapp.writes()).toHaveLength(1);
});

it.each([true, false])('asks if a remote edit was first seen without a chat after restart: adding %s', async adding => {
  const { label, tag } = await linked(adding ? [b] : [a, b]);
  await change(a, () => adding ? ['VIP'] : []);
  whatsapp.chats.delete(a);
  await reopen(0);
  await settle();
  expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  whatsapp.chats.add(a);
  await settle();
  expect(whatsapp.writes()).toEqual([]);
  expect(whatsapp.members(label)).toEqual(adding ? [b] : [a, b]);
  expect(links.getView().links[tag.id!][adding ? 'removed' : 'untagged']).toEqual([a]);
});

describe('edits made while a tag comparison is waiting', () => {
  it.each([true, false])('saves within one second without a WhatsApp reply and asks on restart, adding: %s', async adding => {
    vi.spyOn(syncState, 'isCloudSyncEnabled').mockResolvedValue(true);
    const { tag, label } = await linked(adding ? [b] : [a, b]);
    const now = Date.now();
    vi.useRealTimers();
    vi.useFakeTimers({ now, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    links.start(cloud);
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const reading = new Promise<void>(resolve => { started = resolve; });
    whatsapp.before = async type => { if (type === 'GET_LISTS') { started(); await wait; } };
    const edit = change(a, () => adding ? ['VIP'] : []);
    await reading;
    links.stop();
    await vi.advanceTimersByTimeAsync(1000);
    const saved = await (await import('node:timers/promises')).setTimeout(50).then(() => db.contacts.get(a));
    release();
    await edit;
    expect(saved!.customData.customTags).toEqual(adding ? ['VIP'] : []);
    expect(await db.settings.where('key').startsWith('tagLinkState:edit:').count()).toBe(0);
    whatsapp.before = () => {};
    await reopen(0);
    await settle();
    expect(whatsapp.members(label)).toEqual(adding ? [b] : [a, b]);
    expect(links.getView().links[tag.id!][adding ? 'removed' : 'untagged']).toEqual([a]);
  });

  it('stops a manual edit if the account changes during the contact lookup', async () => {
    await linked([b]);
    links.start(cloud);
    const get = contactService.get;
    vi.spyOn(contactService, 'get').mockImplementationOnce(async id => {
      const contact = await get(id);
      switchUserDatabase('tag-links-2');
      await person(a, ['Blue']);
      invalidateContactCache();
      return contact;
    });
    try {
      await change(a, () => ['VIP']).catch(() => {});
      expect((await db.contacts.get(a))!.customData.customTags).toEqual(['Blue']);
    } finally {
      await db.contacts.delete(a);
      switchUserDatabase('tag-links');
      invalidateContactCache();
    }
  });

  it('keeps a manual addition while the previous removal answer is in flight', async () => {
    const { tag, label } = await linked([a, b]);
    await change(a, () => []);
    await reopen(0);
    links.start(cloud);
    await settle();
    expect(links.getView().links[tag.id!].untagged).toEqual([a]);
    whatsapp.before = async type => {
      if (type === 'CHANGE_LIST') {
        await change(a, () => ['VIP']);
        throw new Error('No reply');
      }
    };
    await links.apply(tag.id!, 'untagged', [a]);
    whatsapp.before = () => {};
    expect((await dbUtils.getSetting(`tagLinkState:${tag.id}`, null)).answers?.[a]).toBeUndefined();
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(whatsapp.members(label)).toEqual([a, b]);
  });

  it.each(['new carrier', 'deleted chat'])('keeps checking a resumed removal until the second reading: %s', async kind => {
    vi.spyOn(syncState, 'isCloudSyncEnabled').mockResolvedValue(true);
    const lid = 'a@lid';
    whatsapp.linked = { [a]: lid, [lid]: a };
    whatsapp.chats.add(lid);
    const { tag, label } = await linked([a, b]);
    links.start(cloud);
    await change(a, () => []);
    links.stop();
    await reopen(0);
    await links.run();
    later(1000);
    if (kind === 'new carrier') whatsapp.lists.get(label)!.chats.add(lid);
    else whatsapp.removedChats[a] = Date.now();
    later(30_000);
    await settle();
    expect(whatsapp.writes()).toEqual([]);
    expect(links.getView().links[tag.id!].untagged).toEqual([a]);
  });

  it('keeps all carriers until the last label removal is resolved', async () => {
    const lid = 'a@lid';
    whatsapp.linked = { [a]: lid, [lid]: a };
    whatsapp.chats.add(lid);
    const label = whatsapp.add('VIP', [a, lid]);
    await links.run();
    whatsapp.lists.get(label)!.chats.delete(lid);
    await links.run();
    whatsapp.lists.get(label)!.chats.delete(a);
    event('remove', a, label);
    await settle();
    expect(await tagged('VIP')).toEqual([a]);
    expect(links.getView().links[(await tagOf('VIP')).id!].removed).toEqual([a]);
  });

  it('keeps the unsent edit when the final label read fails', async () => {
    vi.spyOn(syncState, 'isCloudSyncEnabled').mockResolvedValue(true);
    const { label } = await linked([b]);
    links.start(cloud);
    await change(a, () => ['VIP']);
    let reads = 0;
    whatsapp.before = type => { if (type === 'GET_LISTS' && ++reads === 3) throw new Error('No reply'); };
    await links.run();
    links.stop();
    expect(whatsapp.writes()).toEqual([]);
    expect(await db.settings.where('key').startsWith('tagLinkState:edit:').count()).toBe(1);
    whatsapp.before = () => {};
    await reopen(0);
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
  });
});

describe('keeping a tag together', () => {
  it.each(['new name', 'new contact'])('finishes a rename with a concurrent %s', async kind => {
    const { label, tag } = await linked([a, b]);
    whatsapp.lists.get(label)!.name = 'Gold';
    const update = contactService.updateCustomData;
    vi.spyOn(contactService, 'updateCustomData').mockImplementationOnce(async (...args) => {
      await update.apply(contactService, args);
      if (kind === 'new name') {
        await db.customTags.update(tag.id!, { name: 'Platinum' });
        await change(b, () => ['Platinum']);
      } else await change(c, () => ['VIP']);
    });
    await settle();
    const name = kind === 'new name' ? 'Platinum' : 'Gold';
    expect((await customTagService.get(tag.id!))!.name).toBe(name);
    expect(await tagged('VIP')).toEqual([]);
    expect(await tagged(name)).toEqual(kind === 'new name' ? [a, b] : [a, b, c]);
    expect(whatsapp.lists.get(label)!.name).toBe(name);
  });

  it('remembers the observed name when switched off during a label name check', async () => {
    const { label, tag } = await linked([a, b]);
    whatsapp.lists.get(label)!.name = 'Gold';
    let off;
    whatsapp.before = type => { if (type === 'GET_LIST_NAME') off ??= links.setLinked(tag, false); };
    await links.run();
    await off;
    await settle();
    expect((await customTagService.list()).map(row => row.name)).toEqual(['VIP']);
    expect(await linkOf(tag.id!)).toEqual({ on: false, name: 'Gold', labelId: label });
    expect(await tagged('Gold')).toEqual([]);
  });

  it('accepts a genuine name change after a confirmed rename was reversed', async () => {
    const { label, tag } = await linked([a]);
    await links.rename(tag, 'Gold');
    await links.run();
    whatsapp.lists.get(label)!.name = 'VIP';
    await links.run();
    expect(await tagged('VIP')).toEqual([a]);
    whatsapp.lists.get(label)!.name = 'Gold';
    await settle();
    expect(await tagged('Gold')).toEqual([a]);
  });

  it('renames a label whose only customer has no chat', async () => {
    const { label, tag } = await linked([a]);
    whatsapp.chats.delete(a);
    whatsapp.lists.get(label)!.name = 'Gold';
    await settle();
    expect(await tagged('Gold')).toEqual([a]);
    expect(await linkOf(tag.id!)).toMatchObject({ on: true, labelId: label });
  });

  it.each(['before comparison', 'after timeout'])('remembers a join across restart: %s', async when => {
    const tag = await customTagService.create({ name: 'VIP' });
    await change(a, () => ['VIP']);
    const label = whatsapp.add('VIP', [b]);
    await links.run();
    expect(links.getView().links[tag.id!].twin).toBeDefined();
    if (when === 'before comparison') vi.spyOn(links, 'run').mockResolvedValueOnce();
    else whatsapp.silent = ['CHANGE_LIST'];
    await links.setLinked(tag, true, true);
    whatsapp.silent = [];
    await reopen(31_000);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(links.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  });
});

it.each(['local stop', 'unreadable'])('resumes an unchanged requested deletion after %s', async kind => {
  const { label, tag } = await linked([a, b]);
  if (kind === 'local stop') {
    const remove = customTagService.delete;
    vi.spyOn(customTagService, 'delete').mockImplementationOnce(async id => {
      await remove.call(customTagService, id);
      setCover('CONNECTING');
    });
    await expect(links.remove(tag, true)).rejects.toThrow();
    setCover(null);
  } else {
    whatsapp.silent = ['DELETE_LIST'];
    await links.remove(tag, true);
    whatsapp.silent = [];
    await reopen(0);
    vi.mocked(whatsappService.request).mockImplementation(async (type, payload) => {
      const result = await whatsapp.request(type, payload);
      if (type === 'GET_LISTS') result.lists[0].unreadable = true;
      return result;
    });
    await links.run();
    expect(whatsapp.members(label)).toEqual([a, b]);
    vi.mocked(whatsappService.request).mockImplementation(whatsapp.request);
  }
  await reopen(0);
  await settle();
  expect(whatsapp.lists.has(label)).toBe(false);
  expect(await customTagService.list()).toEqual([]);
});

it('does not reconsider a cancelled deletion after the original members return', async () => {
  const { label, tag } = await linked([a]);
  whatsapp.silent = ['DELETE_LIST'];
  await links.remove(tag, true);
  whatsapp.silent = [];
  whatsapp.lists.get(label)!.chats.add(b);
  await reopen(0);
  await links.run();
  whatsapp.lists.get(label)!.chats.delete(b);
  await reopen(0);
  await settle();
  expect(whatsapp.members(label)).toEqual([a]);
  expect(whatsapp.writes()).toHaveLength(1);
});

it('counts unconfirmed page replies toward the repeat limit and keeps the pending indicator', async () => {
  const { tag } = await linked([a]);
  whatsapp.isDeaf = true;
  vi.mocked(whatsappService.request).mockImplementation(async (type, payload) => {
    const result = await whatsapp.request(type, payload);
    return type === 'CHANGE_LIST' ? { ...result, unknown: true } : result;
  });
  await change(b, () => ['VIP']);
  for (const delay of [0, 15_000, 30_000, 60_000, 120_000]) { later(delay); await links.run(); }
  expect(whatsapp.writes()).toHaveLength(3);
  expect(links.getView().links[tag.id!].isPending).toBe(true);
});

it('checks the resumed contact version after the final reading', async () => {
  vi.spyOn(syncState, 'isCloudSyncEnabled').mockResolvedValue(true);
  const { label, tag } = await linked([a, b]);
  links.start(cloud);
  await change(a, () => []);
  links.stop();
  await reopen(0);
  await links.run();
  later(31_000);
  let reads = 0;
  whatsapp.before = async type => {
    if (type === 'GET_LISTS' && ++reads === 3) await contactService.updateCustomData(a, { notes: 'Updated' } as any);
  };
  await settle();
  expect(whatsapp.members(label)).toEqual([a, b]);
  expect(links.getView().links[tag.id!].untagged).toEqual([a]);
});

describe('the last choice for a tag', () => {
  it('cancels a previous delete request when the retry keeps the label', async () => {
    const { label, tag } = await linked([a, b]);
    vi.spyOn(customTagService, 'delete').mockRejectedValueOnce(new Error('Interrupted'));
    await expect(links.remove(tag, true)).rejects.toThrow('Interrupted');
    await links.remove(tag, false);
    await reopen(0);
    await settle();
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(whatsapp.writes()).toEqual([]);
    expect(await customTagService.list()).toEqual([]);
  });

  it.each(['final check', 'later reading'])('cancels deletion when membership changes at the %s before restart', async when => {
    const { label, tag } = await linked([a]);
    const chats = whatsapp.lists.get(label)!.chats;
    let reads = 0;
    if (when === 'final check') whatsapp.before = type => {
      if (type === 'GET_LISTS' && ++reads === 2) chats.add(b);
    };
    else whatsapp.silent = ['DELETE_LIST'];
    await links.remove(tag, true);
    whatsapp.silent = [];
    if (when === 'later reading') { chats.add(b); await links.run(); }
    chats.delete(b);
    whatsapp.requests = [];
    await reopen(0);
    await settle();
    expect(whatsapp.writes()).toEqual([]);
    expect(whatsapp.members(label)).toEqual([a]);
  });

  it('keeps the label if a stored member changes at deletion dispatch', async () => {
    const { tag, label } = await linked([a]);
    whatsapp.before = type => {
      if (type === 'DELETE_LIST') whatsapp.lists.get(label)!.chats.add('new@lid');
    };
    expect((await links.remove(tag, true)).isLabelLeft).toBe(true);
    expect(whatsapp.members(label)).toEqual([a, 'new@lid']);
  });

  it('checks unloaded members before retrying a deletion', async () => {
    const { tag, label } = await linked([a]);
    whatsapp.silent = ['DELETE_LIST'];
    await links.remove(tag, true);
    whatsapp.silent = [];
    whatsapp.lists.get(label)!.chats.add('new@lid');
    whatsapp.requests = [];
    await reopen(0);
    await settle();
    expect(whatsapp.writes()).toEqual([]);
    expect(whatsapp.members(label)).toEqual([a, 'new@lid']);
  });

  it('keeps an unanswered merge when the other customer chat unloads', async () => {
    const tag = await customTagService.create({ name: 'VIP' });
    await change(b, () => ['VIP']);
    const label = whatsapp.add('VIP', [a]);
    await links.run();
    expect(links.getView().links[tag.id!].twin).toBeDefined();
    whatsapp.chats.delete(a);
    await settle();
    expect(links.getView().links[tag.id!].twin).toBeDefined();
    expect(whatsapp.members(label)).toEqual([a]);
    expect(await tagged('VIP')).toEqual([b]);
    expect(whatsapp.writes()).toEqual([]);
  });

  it.each(['initial read', 'final read'])('keeps the removal until the other labelled chat loads at the %s', async when => {
    const lid = 'a@lid';
    whatsapp.linked = { [a]: lid, [lid]: a };
    const label = whatsapp.add('VIP', when === 'initial read' ? [a, lid, b] : [a, b]);
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b]);
    links.start(cloud);
    await change(a, () => []);
    let reads = 0;
    if (when === 'final read') whatsapp.before = type => {
      if (type === 'GET_LISTS' && ++reads === 3) whatsapp.lists.get(label)!.chats.add(lid);
    };
    await links.run();
    expect(whatsapp.members(label)).toEqual([a, lid, b].sort());
    expect(whatsapp.writes()).toEqual([]);
    whatsapp.chats.add(lid);
    await settle();
    expect(await tagged('VIP')).toEqual([b]);
    expect(whatsapp.members(label)).toEqual([b]);
  });

  it.each(['during confirmation', 'during final read'])('keeps a newer local addition %s', async when => {
    const { label } = await linked([a, b]);
    links.start(cloud);
    whatsapp.lists.get(label)!.chats.delete(a);
    await links.run();
    const giveAgain = async () => {
      await change(a, () => []);
      await change(a, () => ['VIP']);
    };
    let reads = 0;
    if (when === 'during confirmation') await giveAgain();
    else whatsapp.before = async type => { if (type === 'GET_LISTS' && ++reads === 3) await giveAgain(); };
    later(31_000);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(whatsapp.members(label)).toEqual([a, b]);
  });

  it.each([true, false])('resumes a manual edit even when the previous membership points the other way: %s', async give => {
    vi.spyOn(syncState, 'isCloudSyncEnabled').mockResolvedValue(true);
    const { label } = await linked(give ? [a, b] : [b]);
    const chats = whatsapp.lists.get(label)!.chats;
    if (give) chats.delete(a);
    else chats.add(a);
    links.start(cloud);
    await change(a, () => give ? [] : ['VIP']);
    await change(a, () => give ? ['VIP'] : []);
    links.stop();
    await reopen(0);
    await settle();
    expect(whatsapp.members(label)).toEqual(give ? [a, b] : [b]);
    expect(await tagged('VIP')).toEqual(whatsapp.members(label));
  });

  it('restarts the interval on an unreadable collection seen during manual editing', async () => {
    const { label } = await linked([a, b]);
    links.start(cloud);
    whatsapp.lists.get(label)!.chats.delete(a);
    await links.run();
    later(20_000);
    vi.mocked(whatsappService.request).mockImplementationOnce(async (type, payload) => {
      const page = await whatsapp.request(type, payload);
      page.lists[0].unreadable = true;
      return page;
    });
    await change(c, () => ['Blue']);
    later(11_000);
    await links.run();
    expect(await tagged('VIP')).toEqual([a, b]);
    later(30_000);
    await links.run();
    expect(await tagged('VIP')).toEqual([b]);
  });

  it.each(['name check', 'cloud read'])('does not reimport a remotely disabled tag during %s', async when => {
    const { label, tag } = await linked([a, b]);
    whatsapp.lists.get(label)!.name = 'Gold';
    const disable = () => db.settings.update(`tagLink:${number}:${tag.id}`, { value: { on: false, labelId: label, name: 'VIP' } });
    if (when === 'name check') whatsapp.before = async type => { if (type === 'GET_LIST_NAME') await disable(); };
    else cloud.read.mockImplementationOnce(async () => { await disable(); return true; });
    await links.run();
    await settle();
    await reopen(0);
    await settle();
    expect((await customTagService.list()).map(tag => tag.name)).toEqual(['VIP']);
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(await tagged('Gold')).toEqual([]);
    expect((await linkOf(tag.id!)).on).toBe(false);
  });

  it('keeps the two customer lists separate if a rename target becomes occupied', async () => {
    const { label, tag } = await linked([a, b]);
    whatsapp.lists.get(label)!.name = 'Gold';
    const update = contactService.updateCustomData;
    vi.spyOn(contactService, 'updateCustomData').mockImplementationOnce(async (...args) => {
      await update.apply(contactService, args);
      await customTagService.create({ name: 'Gold' });
      await change(c, () => ['Gold']);
    });
    await links.run();
    expect(links.getView().links[tag.id!]).toMatchObject({ on: false, isRefused: true });
    await settle();
    expect((await customTagService.list()).map(t => t.name).sort()).toEqual(['Gold', 'VIP']);
    expect(await tagged('VIP')).toEqual([a, b]);
    expect(await tagged('Gold')).toEqual([c]);
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect((await linkOf(tag.id!)).on).toBe(false);
  });

  it('does not treat a rename that was never dispatched as an outgoing name', async () => {
    const { label, tag } = await linked([a, b]);
    await links.rename(tag, 'Gold');
    whatsapp.silent = ['GET_LIST_NAME'];
    await links.run();
    expect(whatsapp.writes()).toEqual([]);
    whatsapp.silent = [];
    await links.rename(await tagOf('Gold'), 'VIP');
    await links.run();
    whatsapp.lists.get(label)!.name = 'Gold';
    await settle();
    expect(await tagged('Gold')).toEqual([a, b]);
  });

  it('does not revive a cancelled answer when a rename times out', async () => {
    const { label, tag } = await linked([a, b]);
    whatsapp.lists.get(label)!.chats.delete(a);
    await reopen(0);
    await settle();
    links.start(cloud);
    whatsapp.chats.delete(a);
    await links.apply(tag.id!, 'removed', [a]);
    await links.rename(tag, 'Gold');
    whatsapp.before = async type => {
      if (type === 'RENAME_LIST') {
        await change(a, () => ['Gold']);
        throw new Error('No reply');
      }
    };
    await links.run();
    expect((await dbUtils.getSetting(`tagLinkState:${tag.id}`, null)).answers?.[a]).toBeUndefined();
    whatsapp.before = () => {};
    whatsapp.chats.add(a);
    later(31_000);
    await settle();
    expect(await tagged('Gold')).toEqual([a, b]);
  });

  it('keeps a batch addition on a contact recreated during confirmation', async () => {
    const { tag, label } = await linked([a, b]);
    await links.setLinked(tag, false);
    await links.setLinked(tag, true);
    links.start(cloud);
    const contacts = await contactService.list();
    whatsapp.lists.get(label)!.chats.delete(a);
    await links.run();
    await dbUtils.deleteContact(a);
    later(31_000);
    const hook = renderHook(() => useBatchOperations(contacts, contactService, vi.fn(), vi.fn(), (key: string) => key));
    act(() => hook.result.current.setBatchSelectedTags(['VIP']));
    await act(async () => {
      expect(await hook.result.current.executeBatchTagOperation(new Set([a, c]))).toMatchObject({ success: 2 });
    });
    hook.unmount();
    const note = await db.settings.get(`tagLinkState:edit:${number}:${tag.id}:${a}`);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b, c]);
    expect(whatsapp.members(label)).toEqual([a, b, c]);
    expect(note?.value).toMatchObject({ labelId: label, mark: (await linkOf(tag.id!)).mark, wanted: true });
  });

  it.each(['signed out', 'batch', 'missing contact'])('stops edits when the account changes: %s', async kind => {
    const contacts = await contactService.list();
    switchUserDatabase('tag-links-2');
    await db.contacts.clear();
    if (kind !== 'missing contact') for (const id of [a, b]) await person(id, ['Blue']);
    switchUserDatabase('tag-links');
    invalidateContactCache();
    links.start(cloud);
    if (kind === 'signed out') isSignedIn = false;
    const get = contactService.get.bind(contactService);
    const lookup = vi.spyOn(contactService, 'get');
    if (kind === 'missing contact') lookup.mockResolvedValueOnce(null);
    lookup.mockImplementationOnce(async id => {
      const old = kind === 'missing contact' ? null : await get(id);
      switchUserDatabase('tag-links-2');
      setOpenNumber('other@c.us');
      invalidateContactCache();
      return old;
    });
    try {
      if (kind === 'signed out') await change(a, () => ['VIP']).catch(() => {});
      else {
        const hook = renderHook(() => useBatchOperations(contacts, contactService, vi.fn(), vi.fn(), (key: string) => key));
        act(() => hook.result.current.setBatchSelectedTags(['VIP']));
        await act(async () => { await hook.result.current.executeBatchTagOperation(new Set([a, b])).catch(() => {}); });
        hook.unmount();
      }
      expect(lookup).toHaveBeenCalledTimes(kind === 'missing contact' ? 2 : 1);
      for (const id of [a, b]) expect((await db.contacts.get(id))?.customData.customTags).toEqual(kind === 'missing contact' ? undefined : ['Blue']);
    } finally {
      await db.contacts.clear();
      switchUserDatabase('tag-links');
      setOpenNumber(number);
      invalidateContactCache();
    }
  });
});
