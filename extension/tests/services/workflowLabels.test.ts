import { afterEach, expect, it, vi } from 'vitest';
import { contactService } from '../../src/services/contactService';
import { workflowService } from '../../src/services/workflowService';

afterEach(() => vi.restoreAllMocks());

it('a flow that chose labels of WhatsApp before reaches nobody until somebody chooses tags', async () => {
  const person = (id: string, customTags: string[]) => ({ id, contactInfo: { serverName: 'Personal', labels: ['3'] }, customData: { customTags } });
  vi.spyOn(contactService, 'list').mockResolvedValue([person('a@c.us', ['VIP']), person('b@c.us', [])] as any);
  const reached = async (filters: any) => (await (workflowService as any).filterContactsByConfig(filters)).map(({ id }: any) => id);
  expect(await reached({ selectedLabels: ['3'] })).toEqual([]);
  expect(await reached({ selectedTags: ['VIP'], selectedLabels: ['3'] })).toEqual([]);
  expect(await reached({ selectedTags: [], wasByLabel: true })).toEqual([]);
  expect(await reached({ selectedTags: ['VIP'], wasByLabel: true })).toEqual(['a@c.us']);
  expect(await reached({ selectedTags: ['VIP'], selectedLabels: [] })).toEqual(['a@c.us']);
  expect(await reached({ selectedTags: [] })).toEqual(['a@c.us', 'b@c.us']);
});

it('tags and labels are followed together with the rule for own contacts', async () => {
  const person = (id: string, customTags: string[], info: object = {}) => ({ id, contactInfo: { id, serverName: 'Personal', ...info }, customData: { customTags } });
  vi.spyOn(contactService, 'list').mockResolvedValue([
    person('chat@c.us', [], { hasChat: true }), person('tagged@c.us', ['VIP']), person('unknown@c.us', []), person('blocked@c.us', ['VIP'], { isContactBlocked: true }),
  ] as any);
  const reached = async (filters: any) => (await workflowService.getRecipients(filters)).map(({ id }: any) => id);
  expect(await reached(null)).toEqual(['chat@c.us', 'tagged@c.us']);
  expect(await reached({ selectedTags: [] })).toEqual(['chat@c.us', 'tagged@c.us']);
  expect(await reached({ selectedTags: ['VIP'] })).toEqual(['tagged@c.us']);
  expect(await reached({ selectedLabels: ['3'] })).toEqual([]);
  expect(await reached({ selectedTags: [], wasByLabel: true })).toEqual([]);
});

it('a person with two saved IDs gets a message for a tag once, and none if either ID is blocked', async () => {
  const person = (id: string, customTags: string[], info: object = {}) => ({ id, contactInfo: { id, serverName: 'Personal', hasChat: true, ...info }, customData: { customTags } });
  vi.spyOn(contactService, 'list').mockResolvedValue([
    person('1@lid', ['VIP'], { duplicateIds: ['1@c.us'] }), person('1@c.us', ['VIP']),
    person('2@lid', [], { duplicateIds: ['2@c.us'] }), person('2@c.us', ['VIP']),
    person('3@lid', ['VIP'], { duplicateIds: ['3@c.us'] }), person('3@c.us', [], { isContactBlocked: true }),
  ] as any);
  expect((await workflowService.getRecipients({ selectedTags: ['VIP'] })).map(({ id }: any) => id)).toEqual(['1@lid', '2@c.us']);
});
