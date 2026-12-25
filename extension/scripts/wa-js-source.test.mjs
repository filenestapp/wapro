import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  copyWaJsBundle,
  resolveLocalWaJsProject,
  resolveWaJsSource,
} from './wa-js-source.mjs';

function createTemporaryDirectory(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('uses the checked-in bundle when no WA-JS source directory is configured', () => {
  const contentDirectory = createTemporaryDirectory('wa-js-source-');
  try {
    const fallbackPath = join(contentDirectory, 'wapro.js');
    writeFileSync(fallbackPath, 'fallback bundle');

    assert.deepEqual(
      resolveWaJsSource({ contentDirectory, environment: {} }),
      {
        bundlePath: fallbackPath,
        kind: 'fallback',
        licensePath: join(contentDirectory, 'wppconnect-wa.js.LICENSE.txt'),
      }
    );
    assert.equal(
      resolveLocalWaJsProject({ buildScript: 'build:prd', environment: {} }),
      null
    );
  } finally {
    rmSync(contentDirectory, { recursive: true, force: true });
  }
});

test('uses the configured local WA-JS project and bundle', () => {
  const contentDirectory = createTemporaryDirectory('wa-js-source-');
  const projectDirectory = createTemporaryDirectory('wa-js-project-');
  try {
    const distDirectory = join(projectDirectory, 'dist');
    mkdirSync(distDirectory);
    writeFileSync(join(distDirectory, 'wppconnect-wa.js'), 'local bundle');
    writeFileSync(
      join(projectDirectory, 'package.json'),
      JSON.stringify({
        name: '@wppconnect/wa-js',
        version: '1.2.3',
        scripts: { 'build:prd': 'webpack' },
      })
    );
    writeFileSync(join(distDirectory, 'wppconnect-wa.js.LICENSE.txt'), 'local notices');
    writeFileSync(join(contentDirectory, 'wapro.js'), 'fallback bundle');

    const environment = { WA_JS_SOURCE_DIR: projectDirectory };
    const source = resolveWaJsSource({ contentDirectory, environment });
    assert.equal(source.kind, 'local');
    assert.equal(source.bundlePath, join(distDirectory, 'wppconnect-wa.js'));

    const outputDirectory = join(projectDirectory, 'output/content');
    copyWaJsBundle(source, outputDirectory);
    const read = (directory, name) => readFileSync(join(directory, name), 'utf8');
    assert.equal(read(outputDirectory, 'wapro.js'), 'local bundle');
    assert.equal(read(outputDirectory, 'wppconnect-wa.js.LICENSE.txt'), 'local notices');
    assert.match(read(outputDirectory, 'wa-js.LICENSE'), /Apache License\s+Version 2\.0/);
    assert.match(read(outputDirectory, 'wa-js.NOTICE'), /modified by WAPro/);
    assert.match(read(outputDirectory, 'wa-js.THIRD-PARTY-LICENSES'), /eventemitter2 [\d.]+ \(MIT\)/);
    assert.equal(read(contentDirectory, 'wapro.js'), 'fallback bundle', 'a build leaves the checked-in bundle alone');

    const project = resolveLocalWaJsProject({
      buildScript: 'build:prd',
      environment,
    });
    assert.equal(project.packageMetadata.version, '1.2.3');
    assert.equal(project.projectDirectory, projectDirectory);
  } finally {
    rmSync(contentDirectory, { recursive: true, force: true });
    rmSync(projectDirectory, { recursive: true, force: true });
  }
});

test('falls back when the configured WA-JS directory is invalid', () => {
  const contentDirectory = createTemporaryDirectory('wa-js-source-');
  try {
    const fallbackPath = join(contentDirectory, 'wapro.js');
    writeFileSync(fallbackPath, 'fallback bundle');

    const source = resolveWaJsSource({
      contentDirectory,
      environment: { WA_JS_SOURCE_DIR: join(contentDirectory, 'missing') },
    });
    assert.equal(source.kind, 'fallback');
    assert.equal(source.bundlePath, fallbackPath);
  } finally {
    rmSync(contentDirectory, { recursive: true, force: true });
  }
});
