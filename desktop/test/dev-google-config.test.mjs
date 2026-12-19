import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import beforePack from '../scripts/dev-google-config.cjs';
import googleOAuth from '../src/google-oauth.cjs';

const localId = '101-local.apps.googleusercontent.com';
const overrideId = '202-override.apps.googleusercontent.com';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'wapro-google-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const projectDir = path.join(root, 'desktop');
  mkdirSync(projectDir);
  const extraMetadata = { waProChannel: 'development', waProDistribution: 'direct' };
  const packager = { projectDir, config: { extraMetadata } };
  return { root, extraMetadata, pack: (env = {}) => beforePack({ packager }, env) };
}

function localEnv(root, contents) {
  mkdirSync(path.join(root, 'server'), { recursive: true });
  writeFileSync(path.join(root, 'server', '.env.local'), contents);
}

test('Dev packaging persists only the public desktop ID for a launch without a shell', (t) => {
  const { root, extraMetadata, pack } = fixture(t);
  localEnv(root, [
    'GOOGLE_OAUTH_CLIENT_ID=303-web.apps.googleusercontent.com',
    'GOOGLE_OAUTH_DESKTOP_CLIENT_SECRET=synthetic-private-value',
    'export GOOGLE_OAUTH_DESKTOP_CLIENT_ID = "' + localId + '" # desktop',
    'UNRELATED=ignored',
  ].join('\r\n'));
  pack();
  assert.deepEqual(extraMetadata, {
    waProChannel: 'development',
    waProDistribution: 'direct',
    wapro: { googleDesktopClientId: localId },
  });
  assert.equal(googleOAuth.resolveDesktopClientId({}, extraMetadata), localId);
  assert.equal(googleOAuth.resolveDesktopClientId({ WA_PRO_GOOGLE_DESKTOP_CLIENT_ID: overrideId }, extraMetadata), overrideId);
});

test('explicit desktop override takes precedence over server environment and local file', (t) => {
  const { root, extraMetadata, pack } = fixture(t);
  localEnv(root, 'GOOGLE_OAUTH_DESKTOP_CLIENT_ID=' + localId);
  pack({ GOOGLE_OAUTH_DESKTOP_CLIENT_ID: localId, WA_PRO_GOOGLE_DESKTOP_CLIENT_ID: ' ' + overrideId + ' ' });
  assert.equal(extraMetadata.wapro.googleDesktopClientId, overrideId);
});

test('a linked checkout can use its Git primary checkout, then prefer its own file', (t) => {
  const { root, extraMetadata, pack } = fixture(t);
  // Minimal Git metadata under the fixture, independent of the real repository.
  const main = path.join(root, 'primary');
  const common = path.join(main, '.git');
  const link = path.join(common, 'worktrees', 'dev');
  for (const dir of [link, path.join(common, 'objects'), path.join(common, 'refs')]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(path.join(root, '.git'), 'gitdir: primary/.git/worktrees/dev\n');
  writeFileSync(path.join(link, 'HEAD'), 'ref: refs/heads/fixture\n');
  writeFileSync(path.join(link, 'commondir'), '../..\n');
  localEnv(main, "GOOGLE_OAUTH_DESKTOP_CLIENT_ID='" + localId + "'");
  pack();
  assert.equal(extraMetadata.wapro.googleDesktopClientId, localId);
  localEnv(root, 'GOOGLE_OAUTH_DESKTOP_CLIENT_ID=' + overrideId);
  pack();
  assert.equal(extraMetadata.wapro.googleDesktopClientId, overrideId);
});

test('missing and invalid IDs keep sign-in unconfigured without logging configuration', (t) => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const { root, extraMetadata, pack } = fixture(t);
  pack();
  localEnv(root, 'GOOGLE_OAUTH_DESKTOP_CLIENT_ID=synthetic-invalid\nGOOGLE_OAUTH_DESKTOP_CLIENT_SECRET=synthetic-secret');
  pack();
  assert.equal(googleOAuth.resolveDesktopClientId({}, extraMetadata), '');
  assert.equal(warnings.mock.callCount(), 2);
  for (const call of warnings.mock.calls) assert.doesNotMatch(call.arguments.join(' '), /synthetic/);
});

test('production skips Dev configuration even if the ID is supplied', (t) => {
  const { extraMetadata, pack } = fixture(t);
  extraMetadata.waProChannel = 'production';
  pack({ WA_PRO_GOOGLE_DESKTOP_CLIENT_ID: overrideId });
  assert.equal(extraMetadata.wapro, undefined);
});
