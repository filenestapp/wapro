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
  resolveLocalWaJsProject,
  resolveWaJsSource,
  syncFallbackWaJsBundle,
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
        licensePath: null,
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
    writeFileSync(join(contentDirectory, 'wapro.js'), 'fallback bundle');

    const environment = { WA_JS_SOURCE_DIR: projectDirectory };
    const source = resolveWaJsSource({ contentDirectory, environment });
    assert.equal(source.kind, 'local');
    assert.equal(source.bundlePath, join(distDirectory, 'wppconnect-wa.js'));
    assert.equal(syncFallbackWaJsBundle(source, { contentDirectory }), true);
    assert.equal(
      readFileSync(join(contentDirectory, 'wapro.js'), 'utf8'),
      'local bundle'
    );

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
