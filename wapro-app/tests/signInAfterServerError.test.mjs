import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { ApiClient } from '../lib/api.ts';

const part = value => btoa(JSON.stringify(value));
const token = (hours, name) => [part({}), part({ exp: Date.now() / 1000 + hours * 3600, user_id: 7, name }), 'x'].join('.');
const GENERAL = 'Something went wrong. Please try again later.';

/** A client whose requests and renewals get these answers, in this order. */
function signedIn(t, stored, { requests, renewals = [] }) {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const renewal = url.endsWith('/refresh-token');
    sent.push(`${renewal ? 'renew' : 'request'} ${init.headers.Authorization}`);
    const answer = (renewal ? renewals : requests).shift();
    if (!answer) throw new TypeError('fetch failed');
    const [status, body] = answer;
    return typeof body === 'string' ? new Response(body, { status }) : Response.json(body, { status });
  });
  const client = new ApiClient('https://test.invalid');
  client.setToken(stored);
  return { client, sent };
}

for (const [name, status, body] of [
  ['500 with the text of an ended sign-in', 500, { code: 500, message: 'error.auth.invalidToken' }],
  ['500 with the code 401', 500, { code: 401, message: GENERAL }],
  ['503', 503, { code: 503, message: GENERAL }],
  ['502 of a proxy', 502, '<html>'],
]) {
  test(`${name} keeps the sign-in`, async t => {
    const { client, sent } = signedIn(t, token(72), { requests: [[status, body]] });
    await assert.rejects(client.request('/api/user/x'), { name: 'ApiError', status });
    assert.equal(client.isAuthenticated(), true);
    assert.equal(sent.length, 1);
  });
}

test('401 ends the sign-in once the renewal is refused', async t => {
  for (const status of [401, 403]) {
    const { client } = signedIn(t, token(72), { requests: [[401, { code: 401 }]], renewals: [[status, { code: status }]] });
    await assert.rejects(client.request('/api/user/x'), { status: 401, code: 401 });
    assert.equal(client.isAuthenticated(), false);
    t.mock.restoreAll();
  }
});

test('401 without a usable body also ends the sign-in', async t => {
  const { client } = signedIn(t, token(72), { requests: [[401, '']], renewals: [[401, '']] });
  await assert.rejects(client.request('/api/user/x'), { status: 401 });
  assert.equal(client.isAuthenticated(), false);
});

test('401 is repeated with the renewed token', async t => {
  const renewed = token(80, 'new');
  const { client, sent } = signedIn(t, token(72), { requests: [[401, { code: 401 }], [200, { code: 0, data: 1 }]], renewals: [[200, { code: 0, data: { token: renewed } }]] });
  assert.equal((await client.request('/api/user/x')).data, 1);
  assert.equal(sent.at(-1), `request Bearer ${renewed}`);
});

for (const [name, answer] of [['500', [500, { code: 500 }]], ['429', [429, { code: 429 }]], ['a page of a proxy', [200, '<html>']]]) {
  test(`a renewal that fails with ${name} keeps the sign-in and is no commercial gate`, async t => {
    const { client } = signedIn(t, token(72), { requests: [[401, { code: 401 }]], renewals: [answer] });
    await assert.rejects(client.request('/api/user/x'), { status: 500, message: GENERAL, isCommercialGate: false });
    assert.equal(client.isAuthenticated(), true);
  });
}

test('a renewal without an answer keeps the sign-in', async t => {
  const { client } = signedIn(t, token(72), { requests: [[401, { code: 401 }]] });
  await assert.rejects(client.request('/api/user/x'), TypeError);
  assert.equal(client.isAuthenticated(), true);
});

test('a request goes out with the current token while an early renewal fails', async t => {
  const current = token(2);
  for (const renewals of [[[500, { code: 500 }]], []]) {
    const { client, sent } = signedIn(t, current, { requests: [[200, { code: 0, data: 1 }]], renewals });
    assert.equal((await client.request('/api/user/x')).data, 1);
    assert.deepEqual(sent, [`renew Bearer ${current}`, `request Bearer ${current}`]);
    t.mock.restoreAll();
  }
});

test('the sign-in form tells a server problem from a wrong password', async t => {
  registerHooks({ resolve: (name, context, next) => next(name === '@/lib/api' ? new URL('../lib/api.ts', import.meta.url).href : name, context) });
  const { authErrorMsg } = await import('../lib/authErrors.ts');
  for (const [status, key] of [[401, 'auth.error.wrongPassword'], [500, 'auth.error.server'], [503, 'auth.error.server']]) {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ code: status, message: 'x' }, { status }));
    const error = await new ApiClient('https://test.invalid').loginWithEmail('a@example.invalid', 'password').then(() => assert.fail(), problem => problem);
    assert.equal(authErrorMsg(error, 'login').key, key);
    t.mock.restoreAll();
  }
});
