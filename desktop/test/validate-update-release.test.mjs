import assert from 'node:assert/strict';
import test from 'node:test';
import { validateUpdateReleaseEnvironment } from '../scripts/validate-update-release.mjs';

test('requires Windows signing unless unsigned updates are explicitly allowed', () => {
  assert.throws(
    () =>
      validateUpdateReleaseEnvironment({
        environment: {
          WA_PRO_UPDATE_URL:
            'https://api.wapro.ai/api/desktop-updates/stable/',
        },
        targetPlatform: 'windows',
      }),
    /WA_PRO_ALLOW_UNSIGNED_WINDOWS_UPDATE=1/
  );
});

test('allows an explicitly approved unsigned Windows update build', () => {
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (message) => warnings.push(message);

  try {
    assert.equal(
      validateUpdateReleaseEnvironment({
        environment: {
          WA_PRO_ALLOW_UNSIGNED_WINDOWS_UPDATE: '1',
          WA_PRO_UPDATE_URL:
            'https://api.wapro.ai/api/desktop-updates/stable/',
        },
        targetPlatform: 'windows',
      }),
      'https://api.wapro.ai/api/desktop-updates/stable/'
    );
  } finally {
    console.warn = originalWarn;
  }

  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /SmartScreen/);
});

test('requires notarization credentials for macOS update releases', () => {
  assert.throws(
    () =>
      validateUpdateReleaseEnvironment({
        environment: {
          WA_PRO_UPDATE_URL:
            'https://api.wapro.ai/api/desktop-updates/stable/',
        },
        targetPlatform: 'mac',
      }),
    /require notarization credentials/
  );
});

test('rejects incomplete Apple ID notarization credentials', () => {
  assert.throws(
    () =>
      validateUpdateReleaseEnvironment({
        environment: {
          APPLE_ID: 'developer@example.com',
          WA_PRO_UPDATE_URL:
            'https://api.wapro.ai/api/desktop-updates/stable/',
        },
        targetPlatform: 'mac',
      }),
    /APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID/
  );
});

test('requires an explicit Keychain path with a notarization profile', () => {
  assert.throws(
    () =>
      validateUpdateReleaseEnvironment({
        environment: {
          APPLE_KEYCHAIN_PROFILE: 'wa-pro-notarization',
          WA_PRO_UPDATE_URL:
            'https://api.wapro.ai/api/desktop-updates/stable/',
        },
        targetPlatform: 'mac',
      }),
    /Missing: APPLE_KEYCHAIN/
  );
});
