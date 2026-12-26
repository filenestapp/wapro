import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {normalizeCompany} from '../lib/company-fields.mjs';

const empty = {legalName: '', address: '', supportEmail: ''};
const valid = {legalName: 'Test Ltd', address: '12 Test Street', supportEmail: 'help+web@team.test'};

test('empty and unfinished details stay hidden', () => {
  assert.deepEqual(normalizeCompany({}), empty);
  for (const value of ['', '  \t', 'TODO', 'Tbd', 'help@example.com', '[company]', 'XXX Ltd']) {
    assert.deepEqual(normalizeCompany({legalName: value, address: value, supportEmail: value}), empty);
  }
});

test('each field is trimmed and checked independently', () => {
  assert.deepEqual(normalizeCompany({
    legalName: ' Test Ltd ', address: ' 12 Test Street ', supportEmail: ' help+web@team.test ',
  }), valid);
  for (const supportEmail of ['help', 'help@', 'help@local', 'a b@team.test', 'a@-team.test', 'todo@team.test']) {
    assert.deepEqual(normalizeCompany({...valid, supportEmail}), {...valid, supportEmail: ''});
  }
});

test('release check reports every missing field and passes only when complete', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'company-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const path = join(dir, 'company.json');
  const script = fileURLToPath(new URL('./check-release.mjs', import.meta.url));
  function check(config) {
    writeFileSync(path, JSON.stringify(config));
    return spawnSync(process.execPath, [script, path], {encoding: 'utf8'});
  }

  const missing = check(empty);
  assert.equal(missing.status, 1);
  assert.ok(missing.stderr.includes(path));
  for (const key of Object.keys(empty)) assert.ok(missing.stderr.includes(key));

  const partial = check({...valid, address: 'TBD', supportEmail: 'invalid'});
  assert.equal(partial.status, 1);
  assert.match(partial.stderr, /address, supportEmail/);
  assert.doesNotMatch(partial.stderr, /legalName/);
  assert.equal(check(valid).status, 0);
});
