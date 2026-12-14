import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const desktopDirectory = path.resolve(import.meta.dirname, '..');

test('uses an electron-builder release with the NSIS PE extraction fix', async () => {
  const packageJson = JSON.parse(
    await readFile(path.join(desktopDirectory, 'package.json'), 'utf8')
  );
  const version = packageJson.devDependencies['electron-builder'];
  const [major, minor, patch] = version.split('.').map(Number);

  assert.equal(version.startsWith('^'), false);
  assert.ok(
    major > 26 || (major === 26 && (minor > 15 || (minor === 15 && patch >= 6))),
    `electron-builder ${version} is affected by the NSIS PE extraction regression`
  );
});

test('validates the installed Windows application before publishing', async () => {
  const [workflow, validationScript, mainSource] = await Promise.all([
    readFile(
      path.resolve(desktopDirectory, '../.github/workflows/desktop-build.yml'),
      'utf8'
    ),
    readFile(
      path.join(desktopDirectory, 'scripts/validate-windows-install.ps1'),
      'utf8'
    ),
    readFile(path.join(desktopDirectory, 'src/main.cjs'), 'utf8'),
  ]);

  assert.match(workflow, /Validate Windows installer installation/);
  assert.match(workflow, /validate-windows-install\.ps1/);
  assert.match(validationScript, /resources\/extension\/manifest\.json/);
  assert.match(validationScript, /--installation-smoke-test/);
  assert.match(mainSource, /WA_PRO_INSTALLATION_SMOKE_OK/);
});
