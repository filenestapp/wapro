// Run with node --test tests/errorMessage.test.mjs.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { errorMessage } from '../src/i18n/errorMessage.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const texts = Object.fromEntries(['en', 'zh'].map(locale => [locale, JSON.parse(read(`../src/i18n/locales/${locale}.json`))]));
const chinese = JSON.parse(read('../src/i18n/locales/serverTexts.zh.json'));
const show = (error, locale, fallback = 'common.saveFailed') =>
  errorMessage(error, fallback, { locale, chinese, t: id => texts[locale][id] ?? assert.fail(`no text ${id}`) });
const answer = (message, status, code = status) => Object.assign(new Error(message), { name: 'ApiError', status, code });

test('texts that tell the user what to do are kept in both languages', () => {
  const role = 'WhatsApp users still have this role and the workspace has no default role. Give them another role first';
  const number = 'Enter the WhatsApp number with its country code, for example +65 8000 1111';
  assert.equal(show(answer(role, 409), 'en'), role);
  assert.match(show(answer(role, 409), 'zh'), /先给这些用户换一个角色/);
  assert.equal(show(answer(number, 400), 'en'), number);
  assert.match(show(answer(number, 400), 'zh'), /国家代码/);
  for (const text of ['missing.translation.error.role.inUse', 'This role is still in use.', '该角色仍在使用中。']) {
    assert.equal(show(answer(text, 409), 'en'), 'Administrators still have this role. Give them another role first.');
    assert.equal(show(answer(text, 409), 'zh'), '还有管理员在使用这个角色，请先给他们换一个角色。');
  }
});

test('the hints are still what the server says', () => {
  const root = new URL('../../server/internal/', import.meta.url);
  const source = readdirSync(root, { recursive: true }).filter(name => name.endsWith('.go') && !name.endsWith('_test.go'))
    .map(name => readFileSync(new URL(name, root), 'utf8')).join('\n');
  // "Browser refresh …" is written by the extension.
  const gone = Object.keys(chinese).filter(text => !text.startsWith('Browser refresh') && !source.includes(JSON.stringify(text)));
  assert.deepEqual(gone, []);
});

test('every sentence that the server answers with has a Chinese text', () => {
  const root = new URL('../../server/internal/', import.meta.url);
  const read = folder => readdirSync(new URL(folder, root)).filter(name => name.endsWith('.go') && !name.endsWith('_test.go'))
    .map(name => readFileSync(new URL(folder + name, root), 'utf8')).join('\n')
    // Without comments, and each statement on one line.
    .replaceAll(/(^|\s)\/\/.*/g, '').replaceAll(/([,({])\s*\n\s*/g, '$1 ');
  const text = String.raw`"([A-Z](?:[^"\\]|\\.)* (?:[^"\\]|\\.)+)"`;
  const find = (source, pattern) => [...source.matchAll(new RegExp(pattern, 'g'))].map(([, found]) => found);
  const created = String.raw`errors\.New\(${text}\)`;
  // The page has its own text for a server error, so the texts of InternalServerError are not shown.
  const answers = read('api/handlers/admin/').replaceAll(/response\.(InternalServerError|Success)\(.*/g, '');
  const sentences = [
    ...find(answers, String.raw`response\.\w*Error\([^"\n]*, ${text}`),
    ...find(answers, String.raw`"message":\s*${text}`),
    ...find(answers, created),
    ...['services/', 'services/integrations/', 'repositories/'].flatMap(folder => find(read(folder), created)),
  ];
  assert.ok(sentences.length > 40, `found only ${sentences.length}`);
  // Only a program can cause these, or no page shows them. A general text is enough.
  const general = [
    'Invalid request body', 'Invalid role ID', 'Invalid userId', 'Invalid API key', 'Invalid email change request', 'Invalid recovery request',
    'ActionIDs and Checked arrays must have the same length', 'Path and payload versions must match.', 'Authentication required', 'Admin authentication required',
    'X-Admin-API-Key is required', 'Valid X-Admin-API-Key is required',
  ];
  assert.deepEqual(general.filter(sentence => !sentences.includes(sentence)), []);
  assert.deepEqual([...new Set(sentences)].filter(sentence => !Object.hasOwn(chinese, sentence) && !general.includes(sentence)), []);
});

test('a Chinese page never shows English of the server', () => {
  assert.equal(show(answer('something new', 409), 'en'), 'something new');
  assert.equal(show(answer('something new', 409), 'zh'), texts.zh['error.conflict']);
  assert.equal(show(answer('something new', 418), 'zh'), texts.zh['common.saveFailed']);
  assert.equal(show(answer('该工作区已停用', 403), 'zh'), '该工作区已停用');
});

test('technical reports are not shown', () => {
  for (const text of ['missing.translation.error.x', "Key: 'Request.Name' Error:Field validation", 'json: cannot unmarshal', 'invalid character \'x\'', 'EOF', '']) {
    for (const locale of ['en', 'zh']) assert.equal(show(answer(text, 400), locale), texts[locale]['error.input'], text);
  }
});

test('without a text the status decides', () => {
  const expected = { 400: 'error.input', 422: 'error.input', 403: 'error.forbidden', 404: 'error.notFound', 409: 'error.conflict', 429: 'auth.error.RATE_LIMITED', 500: 'error.server', 503: 'error.server', 418: 'common.saveFailed' };
  for (const [status, id] of Object.entries(expected)) {
    assert.equal(show({ isAxiosError: true, response: { status: Number(status) } }, 'zh'), texts.zh[id], status);
    // An answer with status 200 has the code only.
    assert.equal(show(answer('', undefined, Number(status)), 'zh'), texts.zh[id], status);
  }
});

test('no answer at all', () => {
  assert.equal(show({ isAxiosError: true, code: 'ECONNABORTED' }, 'zh'), texts.zh['error.timeout']);
  assert.equal(show({ isAxiosError: true, code: 'ERR_NETWORK' }, 'zh'), texts.zh['auth.error.NETWORK']);
  assert.equal(show(new TypeError('x is undefined'), 'zh'), texts.zh['common.saveFailed']);
  assert.equal(show(undefined, 'en'), texts.en['common.saveFailed']);
});
