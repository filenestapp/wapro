import assert from 'node:assert/strict';
import test from 'node:test';
import { packagedChat } from './wa-js-send-fixture.mjs';

test('packaged sends reject invalid groups, mentions and community parents before queueing', async () => {
  const { state, send } = packagedChat();
  state.community = true;
  await assert.rejects(send(), { code: 'can_not_send_message_to_this_groupType' });
  state.community = false;
  await assert.rejects(send('Hi', { mentionedList: ['2@g.us'] }), { code: 'mentioned_is_not_user' });
  // The group disappeared between finding the chat and checking its participants.
  Object.assign(state, { changedGroup: true, read: 0 });
  await assert.rejects(send('Hi @123'), { code: 'not_a_group' });
});

test('packaged sends identify failed chat and account lookups only before sending', async () => {
  const { state, send } = packagedChat();
  for (const [flag, message] of [
    ['noChat', 'Failed to find or create chat for 1@g.us'],
    ['noStore', 'Chat not found in ChatStore for 1@g.us'],
    ['noLid', 'The account LID is unavailable'],
  ]) {
    state[flag] = true;
    await assert.rejects(send(), { code: 'send_lookup_failed', message });
    state[flag] = false;
  }
});

test('packaged sends code a native account lookup exception only in preparation', async () => {
  const { state, send, sendFile, accountLid } = packagedChat();
  state.lidError = new Error('Native LID unavailable');
  assert.throws(accountLid, error => error.message === state.lidError.message && !error.code);
  for (const attempt of [send, sendFile]) {
    await assert.rejects(attempt(), { code: 'send_lookup_failed', message: state.lidError.message });
  }
  assert.equal(state.queued, 0);
});

test('packaged file sends distinguish failed preparation from a rejected send', async () => {
  const { state, sendFile } = packagedChat();
  state.prepError = new Error('Cannot prepare media');
  await assert.rejects(sendFile(), { code: 'file_prep_failed', message: state.prepError.message });
  assert.equal(state.queued, 0);
  state.prepError = null;
  await assert.rejects(sendFile(), error => error.message === 'Lost acknowledgement' && !error.code);
  assert.equal(state.queued, 1);
});
