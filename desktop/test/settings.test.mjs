import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  loadDesktopSettings,
  saveDesktopSettings,
} = require('../src/settings.cjs');

test('desktop debug logging is disabled by default and persists explicitly', async () => {
  const userDataPath = await mkdtemp(
    path.join(os.tmpdir(), 'wa-pro-settings-')
  );

  try {
    assert.deepEqual(loadDesktopSettings(userDataPath), {
      debugEnabled: false,
    });

    saveDesktopSettings(userDataPath, { debugEnabled: true });
    assert.deepEqual(loadDesktopSettings(userDataPath), {
      debugEnabled: true,
    });

    const storedSettings = JSON.parse(
      await readFile(
        path.join(userDataPath, 'desktop-settings.json'),
        'utf8'
      )
    );
    assert.deepEqual(storedSettings, { debugEnabled: true });
  } finally {
    await rm(userDataPath, { recursive: true, force: true });
  }
});
