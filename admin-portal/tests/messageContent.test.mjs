// Run with node --test tests/messageContent.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isMissedCall, messageDetails, messageTitle, readMessageContent } from '../src/utils/messageContent.ts';

const locale = (name) => JSON.parse(readFileSync(new URL(`../src/i18n/locales/${name}.json`, import.meta.url), 'utf8'));
const texts = { en: locale('en'), zh: locale('zh') };
const show = (content, language = 'en') => {
  const t = (id) => {
    assert.ok(texts[language][id], `${language}: ${id}`);
    return texts[language][id];
  };
  return [messageTitle(content, t), messageDetails(content, t, (value) => value)].filter(Boolean).join(' | ');
};

// The form in which the extension stores a call. The numbers are not real.
const call = (fields = {}) => JSON.stringify({
  id: 'false_100000000000001@lid_ABC', from: '100000000000001@lid', fromMe: false, timestamp: 1790000000,
  callOutcome: 'Completed', isVideoCall: false, callDuration: 27,
  callParticipants: [{ participant: { user: '100000000000001', server: 'lid' }, outcome: 1 }],
  isCallLink: false, viewMode: 'HISTORY_SYNCED_CALL_LOG', ...fields,
});
const showCall = (fields, isFromMe = false, language) => show(readMessageContent(call(fields), 'call_log', isFromMe), language);

test('a call shows who called, how, the result and the duration', () => {
  assert.equal(showCall(), 'Incoming voice call | Answered · 0:27');
  assert.equal(showCall({}, false, 'zh'), '语音来电 | 已接通 · 0:27');
  assert.equal(showCall({ isVideoCall: true, callDuration: 125 }, true, 'zh'), '拨出的视频通话 | 已接通 · 2:05');
  assert.equal(showCall({ callOutcome: 'AcceptedElsewhere', callDuration: 0 }), 'Incoming voice call | Answered on another device');
});

test('a call that was not taken names the side', () => {
  const rest = { callDuration: 0 };
  assert.equal(showCall({ ...rest, callOutcome: 'Missed' }, false, 'zh'), '语音来电 | 未接');
  assert.equal(showCall({ ...rest, callOutcome: 'Missed' }, true, 'zh'), '拨出的语音通话 | 无人接听');
  assert.equal(showCall({ ...rest, callOutcome: 'Rejected' }, false, 'zh'), '语音来电 | 已拒接');
  assert.equal(showCall({ ...rest, callOutcome: 'Rejected' }, true, 'zh'), '拨出的语音通话 | 对方已拒接');
  assert.equal(showCall({ ...rest, callOutcome: 'Canceled' }, true, 'zh'), '拨出的语音通话 | 已取消');
  assert.equal(showCall({ ...rest, callOutcome: 'SILENCED_BY_DND' }), 'Incoming voice call | Missed (silenced)');
  assert.equal(isMissedCall(readMessageContent(call({ callOutcome: 'Missed' }), 'call_log', false)), true);
  assert.equal(isMissedCall(readMessageContent(call({ callOutcome: 'Missed' }), 'call_log', true)), false);
  assert.equal(isMissedCall(readMessageContent(call(), 'call_log', false)), false);
});

test('group calls and call links are named', () => {
  assert.equal(showCall({ callParticipants: [{}, {}] }), 'Incoming voice call | Answered · 0:27 · Group call');
  assert.equal(showCall({ id: 'false_1@g.us_ABC', isCallLink: true }), 'Incoming voice call | Answered · 0:27 · Group call · Call link');
});

test('a call with missing or broken fields still has a text', () => {
  for (const body of ['', '{}', 'null', '[]', '{"callOutcome":', 'text']) {
    assert.equal(show(readMessageContent(body, 'call_log', false)), 'Incoming call', body);
  }
  const broken = { id: { _serialized: 'x' }, callOutcome: 7, isVideoCall: null, callDuration: 'long', callParticipants: null };
  assert.equal(showCall(broken, true), 'Outgoing call');
  assert.equal(showCall({ callOutcome: 'SomethingNew' }), 'Incoming voice call | 0:27');
});

test('without a type, as in the list of contacts, the data is recognized', () => {
  assert.equal(show(readMessageContent(call())), 'Incoming voice call | Answered · 0:27');
  assert.equal(show(readMessageContent(call({ fromMe: undefined, id: 'true_1@lid_A' }))), 'Outgoing voice call | Answered · 0:27');
  assert.equal(show(readMessageContent('{"callDuration":5}')), 'Call | 0:05');
  assert.equal(show(readMessageContent('BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Test Person\r\nEND:VCARD')), 'Test Person | Contact');
});

test('what a person wrote stays as it is', () => {
  assert.equal(readMessageContent(call(), 'chat', false), null);
  for (const body of ['Hello', '', '{"a":1}', '{not json}', '[1]', 'null']) {
    assert.equal(readMessageContent(body), null, body);
    assert.equal(readMessageContent(body, 'chat', false), null, body);
  }
  assert.equal(readMessageContent('Yes', 'buttons_response', false), null);
  assert.equal(readMessageContent('https://example.com/a.jpg', 'image', false), null);
});

test('no other type shows its data', () => {
  const event = JSON.stringify({ eventName: 'Demo', eventStartTime: 1790000000 });
  assert.equal(show(readMessageContent(event, 'event_creation', false)), `Demo | Event · ${new Date(1790000000000).toISOString()}`);
  assert.equal(show(readMessageContent('{}', 'event_response', false)), 'Event');
  const list = JSON.stringify({ title: '', description: 'Choose one', buttonText: 'Open', sections: [] });
  assert.equal(show(readMessageContent(list, 'list', false)), 'Choose one | List message');
  assert.equal(show(readMessageContent(`/9j/${'A'.repeat(400)}`, 'location', false)), 'Location');
  assert.equal(show(readMessageContent('BEGIN:VCARD\nitem1.TEL:+1\nEND:VCARD', 'vcard', false)), 'Contact');
  assert.equal(show(readMessageContent('', 'poll_creation', false)), 'Poll');
  const types = ['call_log', 'event_creation', 'event_new', 'list', 'vcard', 'multi_vcard', 'location', 'poll_creation', 'product', 'order',
    'groups_v4_invite', 'gp2', 'e2e_notification', 'protocol', 'revoked', 'ciphertext', 'interactive', 'something_new', 'constructor'];
  for (const language of ['en', 'zh']) {
    for (const type of types) {
      for (const body of ['', '{"secret":1}', '{"secret":', '[{"secret":1}]']) {
        assert.doesNotMatch(show(readMessageContent(body, type, false), language), /secret|[{}[\]]/, `${type} ${body}`);
      }
    }
  }
});
