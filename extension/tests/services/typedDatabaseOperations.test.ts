import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDatabase, type WAProDatabase } from '../../src/utils/database/schema';
import { messageIndexOperations } from '../../src/utils/database/operations/messageIndex';

let database: WAProDatabase;
vi.mock('../../src/utils/database', () => ({ get db() { return database; } }));

beforeEach(() => {
  database = createDatabase('synthetic-index-' + crypto.randomUUID());
});
afterEach(async () => { await database.delete(); });

it('counts deleted campaign entries and preserves other campaigns', async () => {
  for (const [messageId, campaignId] of [['one', 'first'], ['two', 'first'], ['three', 'other']]) {
    await messageIndexOperations.add({ messageId, campaignId, timestamp: 1, contactId: 'fixture' });
  }
  expect(await messageIndexOperations.removeByCampaign('first')).toBe(2);
  expect(await messageIndexOperations.removeByCampaign('first')).toBe(0);
  expect(await messageIndexOperations.getCount()).toBe(1);
  expect(await messageIndexOperations.get('three')).toMatchObject({ campaignId: 'other' });
});

it('normalizes updated knowledge tags and keeps them on unrelated edits', async () => {
  const entries = database.knowledgeEntries;
  await entries.add({ id: 'test', title: 'Topic', answer: 'Initial' });
  await entries.update('test', { tags: ['  quote ', ' ', 'payment'] });
  await entries.update('test', { answer: 'Changed' });
  expect(await entries.get('test')).toMatchObject({ tags: ['quote', 'payment'], answer: 'Changed', version: 3 });
});
