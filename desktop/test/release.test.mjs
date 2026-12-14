import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createReleasePlan,
  parseEnvironmentFile,
  parseReleaseArguments,
} from '../scripts/release.mjs';

test('creates a production release plan for a complete macOS build', () => {
  const options = parseReleaseArguments([
    '--platform=mac',
    '--publish',
    '--notes=Bug fixes',
  ]);
  const plan = createReleasePlan(options, {
    hostPlatform: 'darwin',
    hostArchitecture: 'arm64',
  });

  assert.equal(plan.channel, 'production');
  assert.equal(plan.platform, 'mac');
  assert.equal(plan.architecture, 'all');
  assert.equal(plan.publish, true);
  assert.equal(plan.incrementVersion, true);
});

test('supports publishing a coordinated second platform without a version increment', () => {
  const options = parseReleaseArguments([
    '--platform=windows',
    '--no-increment',
    '--publish',
  ]);

  assert.equal(options.incrementVersion, false);
  assert.equal(options.publish, true);
});

test('rejects an update publish for a development build', () => {
  assert.throws(
    () => parseReleaseArguments(['--channel=development', '--publish']),
    /Development builds cannot be published/
  );
});

test('supports an unsigned macOS build without incrementing the version', () => {
  const options = parseReleaseArguments([
    '--platform=mac',
    '--skip-signing',
  ]);

  assert.equal(options.skipSigning, true);
  assert.equal(options.incrementVersion, false);
  assert.equal(options.publish, false);
});

test('rejects publishing an unsigned macOS build', () => {
  assert.throws(
    () => parseReleaseArguments(['--platform=mac', '--skip-signing', '--publish']),
    /cannot be combined with --publish/
  );
});

test('rejects unsigned Windows builds through the release command', () => {
  assert.throws(
    () => parseReleaseArguments(['--platform=windows', '--skip-signing']),
    /supported only for macOS/
  );
});

test('requires a release directory when publishing existing artifacts', () => {
  assert.throws(
    () => parseReleaseArguments(['--publish-only']),
    /requires --release-dir/
  );
});

test('parses quoted values and comments from a local release environment', () => {
  const environment = parseEnvironmentFile([
    '# Local-only release credentials',
    'WA_PRO_UPDATE_URL="https://api.wapro.ai/api/desktop-updates/stable/"',
    'WA_PRO_UPDATE_API_KEY=release-key # never commit this',
    '',
  ].join('\n'));

  assert.deepEqual(environment, {
    WA_PRO_UPDATE_URL: 'https://api.wapro.ai/api/desktop-updates/stable/',
    WA_PRO_UPDATE_API_KEY: 'release-key',
  });
});
