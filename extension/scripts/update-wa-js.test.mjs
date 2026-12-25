import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { paths, readRecord, sha256 } from './update-wa-js.mjs';

test('the checked-in WA-JS files are the ones that source.json records', () => {
  const record = readRecord();
  assert.match(record.commit, /^[0-9a-f]{40}$/);
  for (const [name, expected] of Object.entries(record.sha256)) {
    assert.equal(sha256(paths[name]), expected, `${paths[name]} changed without "npm run update:wa-js"`);
  }
  assert.deepEqual(Object.keys(record.sha256).sort(), ['bundle', 'changes', 'license', 'notices', 'packages']);
  assert.ok(readFileSync(paths.bundle, 'utf8').includes(`wppconnect-team/wa-js v${record.version} */`));
});
