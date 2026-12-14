import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { createChromeUserAgent } = require('../src/browser-identity.cjs');

const chromeVersion = '150.0.7871.129';

test('creates a Chrome-compatible macOS user agent', () => {
  const userAgent = createChromeUserAgent(chromeVersion, 'darwin');

  assert.equal(
    userAgent,
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
      'AppleWebKit/537.36 (KHTML, like Gecko) ' +
      'Chrome/150.0.7871.129 Safari/537.36'
  );
  assert.doesNotMatch(userAgent, /Electron|wa-pro-desktop|WA Pro/i);
});

test('creates platform-specific Windows and Linux user agents', () => {
  assert.match(
    createChromeUserAgent(chromeVersion, 'win32'),
    /\(Windows NT 10\.0; Win64; x64\)/
  );
  assert.match(
    createChromeUserAgent(chromeVersion, 'linux'),
    /\(X11; Linux x86_64\)/
  );
});

test('rejects invalid Chromium versions', () => {
  assert.throws(
    () => createChromeUserAgent('latest', 'darwin'),
    /Invalid Chromium version/
  );
});
