import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { nextVersion, setVersion, versionFiles } from './release-version.mjs';

const repository = resolve(fileURLToPath(import.meta.url), '../../..');
const read = (root, name) => JSON.parse(readFileSync(join(root, name), 'utf8'));

test('the extension and the desktop app have the same version', () => {
  const versions = versionFiles.map((name) => read(repository, name).version);
  versions.push(read(repository, 'desktop/package-lock.json').packages[''].version);
  assert.deepEqual([...new Set(versions)], [versions[0]]);
});

test('a release version has to be newer and valid for the stores', () => {
  assert.equal(nextVersion('1.0.119', 'patch'), '1.0.120');
  assert.equal(nextVersion('1.0.119', 'minor'), '1.1.0');
  assert.equal(nextVersion('1.0.119', 'major'), '2.0.0');
  assert.equal(nextVersion('1.0.119', '1.0.200'), '1.0.200');
  for (const change of ['1.0.119', '1.0.99', '0.9.200', '1.0.65536', '1.0.0120', '1.0', 'next', undefined]) {
    assert.throws(() => nextVersion('1.0.119', change), undefined, String(change));
  }
});

test('one command changes only the version in every file', () => {
  const root = mkdtempSync(join(tmpdir(), 'release-version-'));
  try {
    for (const name of versionFiles) cpSync(join(repository, name), join(root, name));
    const { current, next } = setVersion('patch', root);
    for (const name of versionFiles) {
      const before = readFileSync(join(repository, name), 'utf8').split('\n');
      const after = readFileSync(join(root, name), 'utf8').split('\n');
      const changed = after.filter((line, index) => line !== before[index]);
      assert.equal(after.length, before.length, name);
      assert.equal(changed.length, name.endsWith('package-lock.json') ? 2 : 1, name);
      assert.ok(changed.every((line) => line.includes(`"version": "${next}"`)), `${name}: ${current} to ${next}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
