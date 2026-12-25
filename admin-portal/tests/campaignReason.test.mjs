// Run with node --test tests/campaignReason.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { campaignReason } from '../src/pages/campaignReason.ts';

test('the reasons that the extension stores have a text', () => {
  assert.deepEqual(campaignReason('GUEST_BULK_LIMIT'), { id: 'campaigns.reason.guestLimit' });
  assert.deepEqual(campaignReason('WHATSAPP_NOT_ANSWERING'), { id: 'campaigns.reason.noAnswer' });
  assert.deepEqual(campaignReason('DEVICE_OFFLINE'), { id: 'campaigns.reason.offline' });
  assert.deepEqual(campaignReason('SCHEDULE_MISSED'), { id: 'campaigns.reason.scheduleMissed' });
  assert.deepEqual(campaignReason('CSV_RECOVERY_BLOCKED'), { id: 'campaigns.reason.csv' });
  for (const reason of ['toString', 'Failed to fetch', '']) assert.equal(campaignReason(reason), null, reason);
});

test('an automatic pause keeps its numbers', () => {
  const source = readFileSync(new URL('../../extension/src/services/sendCampaignMessage.ts', import.meta.url), 'utf8');
  const [, sentence] = /const reason = `(Paused automatically .*)`;/.exec(source);
  const numbers = ['60', '20'];
  const reason = sentence.replace(/\$\{.*?\}(?=%| )/g, () => numbers.shift());
  assert.equal(reason, 'Paused automatically because failure rate reached 60% after 20 attempts');
  assert.deepEqual(campaignReason(reason), { id: 'campaigns.reason.failureRate', values: { percent: 60, count: 20 } });
});
