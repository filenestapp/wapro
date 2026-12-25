import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { ApiClient } from '../lib/api.ts';

const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (hours, name, user = 7, tenant = 3) => [part({}), part({ exp: Date.now() / 1000 + hours * 3600, user_id: user, tenant_id: tenant, name }), 'x'].join('.');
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
  ['403', 403, { code: 403, message: 'x' }],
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

for (const [name, answer] of [['500', [500, { code: 500 }]], ['400', [400, { code: 400 }]], ['404', [404, { code: 404 }]], ['429', [429, { code: 429 }]], ['a page of a proxy', [200, '<html>']]]) {
  test(`a renewal that fails with ${name} keeps the sign-in and is no commercial gate`, async t => {
    const { client } = signedIn(t, token(72), { requests: [[401, { code: 401 }]], renewals: [answer] });
    await assert.rejects(client.request('/api/user/x'), { status: 500, message: GENERAL, isCommercialGate: false });
    assert.equal(client.isAuthenticated(), true);
  });
}

test('a renewal without an answer keeps the sign-in', async t => {
  const { client } = signedIn(t, token(72), { requests: [[401, { code: 401 }]] });
  await assert.rejects(client.request('/api/user/x'), { code: 'RENEWAL_FAILED', message: GENERAL });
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

registerHooks({ resolve: (name, context, next) => next(name === '@/lib/api' ? new URL('../lib/api.ts', import.meta.url).href : name, context) });
const { authErrorMsg, requestErrorText } = await import('../lib/authErrors.ts');

test('the sign-in form tells a server problem from a wrong password', async t => {
  for (const [status, key] of [[401, 'auth.error.wrongPassword'], [500, 'auth.error.server'], [503, 'auth.error.server']]) {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ code: status, message: 'x' }, { status }));
    const error = await new ApiClient('https://test.invalid').loginWithEmail('a@example.invalid', 'password').then(() => assert.fail(), problem => problem);
    assert.equal(authErrorMsg(error, 'login').key, key);
    t.mock.restoreAll();
  }
});

test('an answer with status 200 and the code 401 is no ended sign-in', async t => {
  const { client, sent } = signedIn(t, token(72), { requests: [[200, { code: 401, message: 'x' }]] });
  await assert.rejects(client.request('/api/user/x'), { code: 401 });
  assert.equal(client.isAuthenticated(), true);
  assert.equal(sent.length, 1);
});

test('a request without a sign-in is not renewed', async t => {
  const { client, sent } = signedIn(t, token(72), { requests: [[401, { code: 401 }]] });
  client.clearToken();
  await assert.rejects(client.request('/api/user/x'), { status: 401 });
  assert.deepEqual(sent, ['request undefined']);
});

test('a failed renewal keeps its status, has a text in the language of the app, and the next one is sent again', async t => {
  const renewed = token(80, 'new');
  const { client, sent } = signedIn(t, token(72), {
    requests: [[401, { code: 401 }], [401, { code: 401 }], [200, { code: 0, data: 1 }]],
    renewals: [[503, { code: 503 }], [200, { code: 0, data: { token: renewed } }]],
  });
  const error = await client.request('/api/user/x').then(() => assert.fail(), problem => problem);
  assert.equal(error.status, 503);
  assert.equal(requestErrorText(key => key, error, 'fallback'), 'auth.error.server');
  assert.equal(requestErrorText(key => key, new Error('other'), 'fallback'), 'other');
  assert.equal(requestErrorText(key => key, null, 'fallback'), 'fallback');
  assert.equal((await client.request('/api/user/x')).data, 1);
  assert.equal(sent.filter(line => line.startsWith('renew')).length, 2);
});

test('requests at the same time share one renewal', async t => {
  const { client, sent } = signedIn(t, token(72), {
    requests: [[401, { code: 401 }], [401, { code: 401 }], [200, { code: 0, data: 1 }], [200, { code: 0, data: 2 }]],
    renewals: [[200, { code: 0, data: { token: token(80, 'new') } }]],
  });
  assert.deepEqual((await Promise.all([client.request('/api/user/x'), client.request('/api/user/y')])).map(answer => answer.data).sort(), [1, 2]);
  assert.equal(sent.filter(line => line.startsWith('renew')).length, 1);
});

/** Answers a request at once and a renewal when the test says so. */
function delayedRenewal(t, status = 200) {
  const sent = [];
  const waiting = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const renewal = url.endsWith('/refresh-token');
    sent.push(`${renewal ? 'renew' : 'request'} ${init.headers.Authorization}`);
    if (renewal) return new Promise(resolve => waiting.push((code, body) => resolve(Response.json(body, { status: code }))));
    return Response.json({ code: status === 200 ? 0 : status, data: 1 }, { status });
  });
  const asked = async count => {
    for (let turn = 0; waiting.length < count; turn += 1) {
      assert.ok(turn < 1000, 'no renewal was sent');
      await new Promise(resolve => setImmediate(resolve));
    }
  };
  return { sent, waiting, asked };
}
const NEW = [200, { code: 0, data: { token: token(80, 'late') } }];
const REFUSED = [401, { code: 401 }];
const FAILED = [500, { code: 500 }];

for (const [when, hours, status] of [['before the request', 2, 200], ['after 401', 72, 401]]) {
  for (const [name, answer] of [['a new token', NEW], ['a refusal', REFUSED], ['a failure', FAILED]]) {
    for (const next of [null, token(90, 'next', 8), token(90, 'same user')]) {
      test(`a request is only sent for the sign-in it was made for (renewal ${when}, ${name}, ${next ? 'another sign-in' : 'signed out'})`, async t => {
        const first = token(hours);
        const { sent, waiting, asked } = delayedRenewal(t, status);
        const client = new ApiClient('https://test.invalid');
        client.setToken(first);
        const request = client.request('/api/user/x', { method: 'POST' });
        await asked(1);
        if (next) client.setToken(next); else client.clearToken();
        waiting[0](...answer);
        const error = await request.then(() => assert.fail(), problem => problem);
        assert.equal(error.code, 'SIGN_IN_CHANGED');
        assert.equal(requestErrorText(key => key, error, 'fallback'), 'auth.error.signInChanged');
        assert.equal(authErrorMsg(error, 'code').key, 'auth.error.signInChanged');
        assert.equal(client.isAuthenticated(), Boolean(next));
        assert.deepEqual(sent, status === 200 ? [`renew Bearer ${first}`] : [`request Bearer ${first}`, `renew Bearer ${first}`]);
      });
    }
  }
}

test('401 is not repeated when the sign-in changed before the answer', { timeout: 5000 }, async t => {
  let answer;
  const sent = [];
  t.mock.method(globalThis, 'fetch', (url, init) => {
    sent.push(init.headers.Authorization);
    return new Promise(resolve => { answer = () => resolve(Response.json({ code: 401 }, { status: 401 })); });
  });
  const first = token(72);
  const client = new ApiClient('https://test.invalid');
  client.setToken(first);
  const request = client.request('/api/user/x');
  client.setToken(token(90, 'next', 8));
  answer();
  await assert.rejects(request, { code: 'SIGN_IN_CHANGED' });
  assert.equal(client.isAuthenticated(), true);
  assert.deepEqual(sent, [`Bearer ${first}`]);
});

test('a new sign-in does not wait for the renewal of the one before', async t => {
  const { sent, waiting, asked } = delayedRenewal(t);
  const next = token(2, 'next', 8);
  const client = new ApiClient('https://test.invalid');
  client.setToken(token(2));
  const before = assert.rejects(client.request('/api/user/x'), { code: 'SIGN_IN_CHANGED' });
  client.setToken(next);
  const request = client.request('/api/user/y');
  await asked(2);
  // The answer of the first renewal does not hide that the second one is still running.
  waiting[0](...FAILED);
  await before;
  const third = client.request('/api/user/z');
  const renewed = token(80, 'renewed', 8);
  waiting[1](200, { code: 0, data: { token: renewed } });
  await Promise.all([request, third]);
  assert.deepEqual(sent.slice(1), [`renew Bearer ${next}`, `request Bearer ${renewed}`, `request Bearer ${renewed}`]);
});

test('a refusal ends the sign-in for all its requests', async t => {
  const { client } = signedIn(t, token(72), { requests: [REFUSED, REFUSED].map(answer => [...answer]), renewals: [[...REFUSED]] });
  const results = await Promise.allSettled([client.request('/api/user/x'), client.request('/api/user/y')]);
  assert.deepEqual(results.map(result => result.reason?.code), [401, 401]);
  assert.equal(client.isAuthenticated(), false);
});

/** Two pages of one browser share what is stored. */
function browser(t) {
  const stored = new Map();
  globalThis.window = {};
  const own = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) } });
  t.after(() => {
    delete globalThis.window;
    if (own) Object.defineProperty(globalThis, 'localStorage', own); else delete globalThis.localStorage;
  });
  return stored;
}

for (const [name, other] of [['signs out', null], ['signs in as another user', token(90, 'other', 8)], ['signs in to another workspace', token(90, 'other', 7, 4)]]) {
  for (const during of [true, false]) {
    test(`another tab ${name} ${during ? 'during' : 'before'} a renewal: what it stored stays`, async t => {
      const stored = browser(t);
      const { sent, waiting, asked } = delayedRenewal(t, 401);
      new ApiClient('https://test.invalid').setToken(token(72));
      const [tab, otherTab] = [new ApiClient('https://test.invalid'), new ApiClient('https://test.invalid')];
      const change = () => (other ? otherTab.setToken(other) : otherTab.clearToken());
      if (!during) change();
      const request = tab.request('/api/user/x');
      const rejected = assert.rejects(request, { code: 'SIGN_IN_CHANGED' });
      if (during) {
        await asked(1);
        change();
        waiting[0](...NEW);
      }
      await rejected;
      assert.equal(stored.get('wapro_token') ?? null, other);
      assert.equal(sent.length, during ? 2 : 1);
      assert.equal(stored.has('wapro_user_id'), Boolean(other));
      // Signing out always signs out this browser.
      tab.clearToken();
      assert.equal(stored.size, 0);
      // Also from a page that is signed out already.
      otherTab.setToken(token(90, 'other', 8));
      tab.clearToken();
      assert.equal(stored.size, 0);
    });
  }
}

test('a token that another tab renewed is used', async t => {
  const stored = browser(t);
  const renewed = token(80, 'renewed');
  for (const answer of [NEW, REFUSED, FAILED, null]) {
    const during = answer !== null;
    const { sent, waiting, asked } = delayedRenewal(t);
    new ApiClient('https://test.invalid').setToken(token(2));
    const tab = new ApiClient('https://test.invalid');
    if (!during) stored.set('wapro_token', renewed);
    const request = tab.request('/api/user/x');
    if (during) {
      await asked(1);
      stored.set('wapro_token', renewed);
      waiting[0](...answer);
    }
    await request;
    assert.equal(sent.at(-1), `request Bearer ${renewed}`);
    assert.equal(sent.length, during ? 2 : 1);
    assert.equal(stored.get('wapro_token'), renewed);
    t.mock.restoreAll();
  }
});

test('signing out also ends a token that another tab renewed', t => {
  const stored = browser(t);
  const tab = new ApiClient('https://test.invalid');
  tab.setToken(token(72));
  stored.set('wapro_token', token(80, 'renewed'));
  tab.clearToken();
  assert.equal(stored.size, 0);
});

test('a page names its own user, not the one of another tab', t => {
  browser(t);
  const tab = new ApiClient('https://test.invalid');
  tab.setToken(token(72));
  new ApiClient('https://test.invalid').setToken(token(72, 'other', 8));
  assert.equal(tab.getUserId(), '7');
});

for (const [name, result] of [['a refusal', null], ['a new token', token(80, 'late')]]) {
  test(`a sign-in right after ${name} arrived stays and is not used for the request`, async t => {
    const next = token(90, 'next', 8);
    const { client, sent } = signedIn(t, token(72), { requests: [[...REFUSED]] });
    client.refreshToken = () => ({ then(resolve) { client.setToken(next); resolve(result); } });
    await assert.rejects(client.request('/api/user/x'), { status: result ? 0 : 401 });
    assert.equal(client.isAuthenticated(), true);
    assert.equal(sent.length, 1);
  });
}

test('two tokens without a user are not the same sign-in', async t => {
  const stored = browser(t);
  const nameless = hours => [part({}), part({ exp: Date.now() / 1000 + hours * 3600 }), 'x'].join('.');
  delayedRenewal(t, 401);
  const tab = new ApiClient('https://test.invalid');
  tab.setToken(nameless(72));
  stored.set('wapro_token', nameless(90));
  await assert.rejects(tab.request('/api/user/x'), { code: 'SIGN_IN_CHANGED' });
});
