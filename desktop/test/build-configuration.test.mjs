import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveBuildConfiguration,
  supportedBuildMatrix,
} from '../scripts/build-configuration.mjs';

test('resolves the complete macOS architecture matrix', () => {
  const configuration = resolveBuildConfiguration({
    requestedPlatform: 'mac',
    requestedArchitecture: 'all',
  });

  assert.deepEqual(configuration.architectures, [
    'x64',
    'arm64',
    'universal',
  ]);
  assert.deepEqual(configuration.builderArguments, [
    '--mac',
    '--x64',
    '--arm64',
    '--universal',
  ]);
});

test('resolves the complete Windows architecture matrix', () => {
  const configuration = resolveBuildConfiguration({
    requestedPlatform: 'windows',
    requestedArchitecture: 'all',
  });

  assert.deepEqual(configuration.architectures, ['x64', 'arm64', 'ia32']);
  assert.deepEqual(configuration.builderArguments, [
    '--win',
    '--x64',
    '--arm64',
    '--ia32',
  ]);
});

test('maps host platform and architecture for current builds', () => {
  const configuration = resolveBuildConfiguration({
    hostPlatform: 'darwin',
    hostArchitecture: 'arm64',
  });

  assert.equal(configuration.platform, 'mac');
  assert.deepEqual(configuration.architectures, ['arm64']);
});

test('rejects unsupported platform architecture combinations', () => {
  assert.throws(
    () =>
      resolveBuildConfiguration({
        requestedPlatform: 'mac',
        requestedArchitecture: 'ia32',
      }),
    /Unsupported mac architecture/
  );
  assert.deepEqual(supportedBuildMatrix.linux, ['x64', 'arm64']);
});
