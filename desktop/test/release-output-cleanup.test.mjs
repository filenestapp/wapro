import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cleanReleaseOutput } from '../scripts/release-output-cleanup.mjs';

test('removes stale output only for the requested platform', (context) => {
  const outputDirectory = mkdtempSync(
    path.join(os.tmpdir(), 'wa-pro-release-cleanup-')
  );
  context.after(() => rmSync(outputDirectory, { recursive: true, force: true }));

  const macArtifact = path.join(
    outputDirectory,
    'WA Pro Dev-1.0.84-mac-arm64.dmg'
  );
  const windowsArtifact = path.join(
    outputDirectory,
    'WA Pro Dev-1.0.84-win-x64.exe'
  );
  const macDirectory = path.join(outputDirectory, 'mac-arm64');
  const windowsDirectory = path.join(outputDirectory, 'win-unpacked');
  const builderMetadata = path.join(outputDirectory, 'builder-debug.yml');

  writeFileSync(macArtifact, 'mac');
  writeFileSync(windowsArtifact, 'windows');
  mkdirSync(macDirectory);
  mkdirSync(windowsDirectory);
  writeFileSync(builderMetadata, 'metadata');

  const removedPaths = cleanReleaseOutput({
    outputDirectory,
    platform: 'mac',
    productName: 'WA Pro Dev',
  });

  assert.equal(removedPaths.length, 2);
  assert.equal(existsSync(macArtifact), false);
  assert.equal(existsSync(macDirectory), false);
  assert.equal(existsSync(windowsArtifact), true);
  assert.equal(existsSync(windowsDirectory), true);
  assert.equal(existsSync(builderMetadata), true);
});

test('keeps packaged artifacts during post-build cleanup', (context) => {
  const outputDirectory = mkdtempSync(
    path.join(os.tmpdir(), 'wa-pro-release-cleanup-')
  );
  context.after(() => rmSync(outputDirectory, { recursive: true, force: true }));

  const macArtifact = path.join(
    outputDirectory,
    'WA Pro Dev-1.0.86-mac-arm64.dmg'
  );
  const macDirectory = path.join(outputDirectory, 'mac-arm64');

  writeFileSync(macArtifact, 'mac');
  mkdirSync(macDirectory);

  cleanReleaseOutput({
    outputDirectory,
    platform: 'mac',
    productName: 'WA Pro Dev',
    removeArtifacts: false,
  });

  assert.equal(existsSync(macArtifact), true);
  assert.equal(existsSync(macDirectory), false);
});
