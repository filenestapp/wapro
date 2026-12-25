import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { TagLinks } from '../../../src/services/tagLinks';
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
    await change(c, tags => [...tags, 'VIP']);
    await change(a, () => []);
    whatsapp.lists.get(label)!.chats.add(people[3]);
    await links.run();
    expect(whatsapp.members(label)).toEqual([b, c, people[3]]);
    expect(await tagged('VIP')).toEqual([b, c, people[3]]);
  });

  it('takes a tag off only after WhatsApp has shown it twice, or has said so', async () => {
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

  it('keeps the tag of a deleted chat, and labels the chat when it is back', async () => {
    const { label } = await linked([a, b]);
    whatsapp.chats.delete(a);
    whatsapp.lists.get(label)!.chats.delete(a);
    await settle();
    expect(await tagged('VIP')).toEqual([a, b]);
    whatsapp.chats.add(a);
    await links.run();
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

  it('stops when the same thing is changed back again and again', async () => {
    const { label } = await linked([a]);
    for (let round = 0; round < 8; round++) {
      await change(b, tags => [...new Set([...tags, 'VIP'])]);
      await links.run();
      await change(b, () => []);
      await links.run();
    }
    expect(whatsapp.writes().filter(({ payload }) => [...payload.add, ...payload.remove].includes(b))).toHaveLength(3);
    (links as any).onEdit({ detail: { id: b, before: ['VIP'], after: [] } });
    // The panel goes on comparing meanwhile.
    for (let minutes = 0; minutes < 12; minutes += 2) { later(2 * 60_000); await links.run(); }
    expect(whatsapp.members(label)).toEqual([a]);
  });

  it('goes on after the usual time when the clock was set back', async () => {
    const { label } = await linked([a]);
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
    (links as any).onEdit({ detail: { id: b, before: ['VIP'], after: [] } });
    await links.run();
    expect(whatsapp.members(label)).toEqual([a, b]);
    for (let minutes = 0; minutes < 12; minutes += 2) {
      later(2 * 60_000);
      (links as any).onEdit({ detail: { id: b, before: ['VIP'], after: [] } });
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

  it('does not undo a rename that it did not make', async () => {
    const { label, tag } = await linked([a]);
    whatsapp.isDeaf = true;
    await links.rename(tag, 'Gold');
    await links.run();
    await links.run();
    expect((await customTagService.list()).map(({ name }) => name)).toEqual(['Gold']);
    whatsapp.isDeaf = false;
    await links.run();
    expect(whatsapp.lists.get(label)!.name).toBe('Gold');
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
    expect(await linkOf(tag.id!)).toEqual({ on: false });
    whatsapp.add('VIP', [b], label);
    await links.run();
    expect(await tagged('VIP')).toEqual([b]);
    // Its ID is never one that was used before: the cloud would refuse it.
    const ids = [(await tagOf('VIP')).id!];
    await db.customTags.clear();
    await links.remove({ ...tag, id: ids[0] } as any, true).catch(() => {});
    whatsapp.lists.clear();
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
        (links as any).takenOff.set(`${1} ${b}`, Date.now() - 20_000);
        (links as any).database = getCurrentDatabase().name;
        (links as any).firstSeen.set('label Gone', Date.now() - 60_000);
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
