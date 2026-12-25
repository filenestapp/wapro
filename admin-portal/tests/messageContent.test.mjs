// Run with node --test tests/messageContent.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { callOutcome, captionOf, formatDuration, isFileData, isMissedCall, messageDetails, messageTitle, readMessageContent } from '../src/utils/messageContent.ts';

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
  for (const outcome of ['Busy', 'Abandoned', 'Upcoming', 'Silenced']) {
    assert.match(show(readMessageContent(call({ callOutcome: outcome })), 'zh'), /^语音来电 \| [^·]+ · 0:27$/, outcome);
  }
  assert.equal(show(readMessageContent('BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Test Person\r\nEND:VCARD')), 'Test Person | Contact');
});

test('a contact card shows every name, and the number of one contact', () => {
  const card = (name, phone) => `BEGIN:VCARD\nVERSION:3.0\nN:;${name};;;\nFN:${name}\nitem1.TEL;waid=1:${phone}\nEND:VCARD`;
  assert.equal(show(readMessageContent(card('A\\, B', '+1 000'), 'vcard', false)), 'A, B | Contact · +1 000');
  assert.equal(show(readMessageContent(`${card('One', '+1')}\n${card('Two', '+2')}`, 'multi_vcard', false)), 'One, Two | Contact');
});

test('names of old contact files are decoded, and two cards share no number', () => {
  const old = (value, charset = 'UTF-8') => `BEGIN:VCARD\r\nVERSION:2.1\r\nFN;CHARSET=${charset};ENCODING=QUOTED-PRINTABLE:${value}\r\nEND:VCARD`;
  assert.equal(readMessageContent(old('=E5=BC=A0=E4=B8=89'), 'vcard', false).text, '张三');
  assert.equal(readMessageContent(old('=E5=BC=A0=\r\n=E4=B8=89 A')).text, '张三 A');
  assert.equal(readMessageContent(old('=D5=C5', 'GBK'), 'vcard', false).text, '张');
  assert.equal(readMessageContent(old('=E5=BC=A0', 'unknown-1'), 'vcard', false).text, '张');
  assert.equal(readMessageContent('BEGIN:VCARD\nFN:Long\n  name\nPHOTO:AAAA==\nEND:VCARD', 'vcard', false).text, 'Long name');
  const two = 'BEGIN:VCARD\nFN:One\nTEL:+1\nEND:VCARD\nBEGIN:VCARD\nFN:Two\nEND:VCARD';
  assert.equal(show(readMessageContent(two, 'multi_vcard', false)), 'One, Two | Contact');
});

test('only a file is taken for a file', () => {
  const picture = 'A'.repeat(76);
  for (const body of [`/9j/${picture}\n${picture}\r\n${picture}==`, `iVBORw0KGgo${picture}${picture}`, 'data:video/mp4;base64,AAAA']) {
    assert.equal(isFileData(body), true, body);
    assert.equal(captionOf(body), '');
  }
  for (const body of ['data: see below', 'data:image', 'data:a/b', 'A1b2'.repeat(60), '/9j/ hello', `/9j/${picture} and ${picture}`]) {
    assert.equal(isFileData(body), false, body);
    assert.equal(captionOf(body), body);
    assert.equal(readMessageContent(body, 'poll_creation', false).text, body);
  }
});

test('the type can have capital letters', () => {
  assert.equal(show(readMessageContent(call(), 'CALL_LOG', false)), 'Incoming voice call | Answered · 0:27');
  assert.equal(readMessageContent('{"a":1}', 'HSM', false), null);
});

test('the results of the extension have a text on both pages', () => {
  // The names of extension/src/pages/CallLogs/utils/callFormat.ts.
  const names = ['missed', 'completed', 'rejected', 'acceptedelsewhere', 'connected', 'accepted', 'canceled', 'cancelled', 'failed',
    'unavailable', 'busy', 'abandoned', 'ongoing', 'upcoming', 'silenced', 'silencedbydnd', 'silencedunknowncaller'];
  for (const name of names) {
    for (const fromMe of [true, false]) {
      for (const language of ['en', 'zh']) assert.ok(texts[language][`calls.outcome.${callOutcome(name, fromMe)}`], `${name} ${language}`);
    }
  }
  assert.equal(callOutcome('constructor'), undefined);
});

test('a duration has hours when needed and is left out below a second', () => {
  assert.deepEqual([0, 0.4, 5, 65.9, 3725, -1, NaN, undefined].map(formatDuration), ['', '', '0:05', '1:05', '1:02:05', '', '', '']);
  assert.equal(showCall({ callDuration: 0.4 }), 'Incoming voice call | Answered');
});

test('a long text without spaces is not taken for a picture', () => {
  const long = '这是一个很长的问题，'.repeat(20);
  const thumbnail = `/9j/${'A'.repeat(400)}==`;
  for (const type of ['poll_creation', 'product', 'order', 'groups_v4_invite', 'location']) {
    assert.equal(readMessageContent(long, type, false).text, long, type);
    assert.equal(readMessageContent('{"size":1}', type, false).text, '{"size":1}', type);
    assert.equal(readMessageContent(thumbnail, type, false).text, undefined, type);
  }
  assert.equal(captionOf(long), long);
  for (const body of ['', thumbnail, 'data:video/mp4;base64,AAAA', 'https://example.com/a.mp4']) assert.equal(captionOf(body), '');
});

test('what a person wrote stays as it is', () => {
  assert.equal(readMessageContent(call(), 'chat', false), null);
  for (const body of ['Hello', '', '{"a":1}', '{not json}', '[1]', 'null', '{"callDuration":5}', '{"id":7,"callOutcome":"Missed","isVideoCall":false}']) {
    assert.equal(readMessageContent(body), null, body);
    for (const type of ['chat', 'hsm', 'comment', 'buttons_response', 'list_response', 'template_button_reply']) {
      assert.equal(readMessageContent(body, type, false), null, `${type} ${body}`);
    }
  }
  assert.equal(readMessageContent('https://example.com/a.jpg', 'image', false), null);
});

test('data that the extension stores, and data of an unknown type, is never shown', () => {
  const event = JSON.stringify({ eventName: 'Demo', eventStartTime: 1790000000 });
  assert.equal(show(readMessageContent(event, 'event_creation', false)), `Demo | Event · ${new Date(1790000000000).toISOString()}`);
  assert.equal(show(readMessageContent('{}', 'event_response', false)), 'Event');
  const list = JSON.stringify({ title: '', description: 'Choose one', buttonText: 'Open', sections: [] });
  assert.equal(show(readMessageContent(list, 'list', false)), 'Choose one | List message');
  assert.equal(show(readMessageContent(`/9j/${'A'.repeat(400)}`, 'location', false)), 'Location');
  assert.equal(show(readMessageContent('BEGIN:VCARD\nitem1.TEL:+1\nEND:VCARD', 'vcard', false)), 'Contact | +1');
  assert.equal(show(readMessageContent('', 'poll_creation', false)), 'Poll');
  const types = ['call_log', 'event_creation', 'event_new', 'list', 'gp2', 'e2e_notification', 'protocol', 'revoked', 'ciphertext', 'interactive', 'something_new', 'constructor'];
  for (const language of ['en', 'zh']) {
    for (const type of types) {
      for (const body of ['', '{"secret":1}', '{"secret":', '[{"secret":1}]']) {
        assert.doesNotMatch(show(readMessageContent(body, type, false), language), /secret|[{}[\]]/, `${type} ${body}`);
      }
    }
  }
});
