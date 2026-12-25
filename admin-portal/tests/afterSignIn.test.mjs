// Run with node --test tests/afterSignIn.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageAfterSignIn } from '../src/config/afterSignIn.ts';

test('the login page and the start address open the dashboard', () => {
  for (const pathname of ['/', '/login', '/login/']) {
    assert.equal(pageAfterSignIn({ pathname, search: '?x=1' }), '/dashboard');
  }
});

test('a page opened by a link stays, with its query', () => {
  assert.equal(pageAfterSignIn({ pathname: '/billing', search: '?plan=business&interval=year' }), '/billing?plan=business&interval=year');
  assert.equal(pageAfterSignIn({ pathname: '/seats', search: '' }), '/seats');
  assert.equal(pageAfterSignIn({ pathname: '/chat/5/', search: '' }), '/chat/5');
});

test('an address with several slashes stays on this site', () => {
  for (const pathname of ['//host.test/x', '///host.test/x', '/\\host.test/x', '\\\\host.test/x']) {
    const page = pageAfterSignIn({ pathname, search: '' });
    assert.equal(page, '/host.test/x');
    assert.equal(new URL(page, 'https://portal.test').host, 'portal.test');
  }
  assert.equal(pageAfterSignIn({ pathname: '//login', search: '' }), '/dashboard');
});
