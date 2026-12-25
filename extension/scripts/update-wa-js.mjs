#!/usr/bin/env node

// Rebuilds content/wapro.js from a WA-JS commit plus the WAPro changes and records its origin.
// See vendor/wa-js/README.md.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const extensionDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const paths = {
  bundle: resolve(extensionDirectory, 'content/wapro.js'),
  notices: resolve(extensionDirectory, 'content/wppconnect-wa.js.LICENSE.txt'),
  changes: resolve(extensionDirectory, 'vendor/wa-js/wapro-changes.diff'),
  license: resolve(extensionDirectory, 'vendor/wa-js/LICENSE'),
  record: resolve(extensionDirectory, 'vendor/wa-js/source.json'),
};

export const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
export const readRecord = () => JSON.parse(readFileSync(paths.record, 'utf8'));

function run(command, args, cwd, { capture = false, allowFailure = false } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFailure) {
    throw new Error(`${command} ${args.join(' ')} exited with status ${result.status}`);
  }
  return capture ? result.stdout : result.status === 0;
}

const git = (cwd, args, options) =>
  run('git', ['-c', 'user.name=WAPro', '-c', 'user.email=wapro@localhost', '-c', 'commit.gpgsign=false', ...args], cwd, options);
const head = (cwd) => git(cwd, ['rev-parse', 'HEAD'], { capture: true }).trim();

/** Checks out `target` with the WAPro changes as one commit on top of it. */
function prepareSource(directory, record, target) {
  git(directory, ['init', '--quiet']);
  git(directory, ['fetch', '--quiet', '--depth=1', record.repository, record.commit]);
  git(directory, ['checkout', '--quiet', '--detach', 'FETCH_HEAD']);
  if (head(directory) !== record.commit) throw new Error(`Expected WA-JS ${record.commit}, got ${head(directory)}`);
  git(directory, ['apply', '--index', paths.changes]);
  git(directory, ['commit', '--quiet', '--no-verify', '-m', 'WAPro changes']);
  const changes = head(directory);

  git(directory, ['fetch', '--quiet', '--depth=1', record.repository, target]);
  const commit = git(directory, ['rev-parse', 'FETCH_HEAD^{commit}'], { capture: true }).trim();
  if (commit === record.commit) return;

  git(directory, ['checkout', '--quiet', '--detach', commit]);
  if (!git(directory, ['cherry-pick', changes], { allowFailure: true })) {
    throw new Error(
      `The WAPro changes conflict with WA-JS ${commit}.\n` +
        `Resolve them in ${directory}, run "git cherry-pick --continue" there, then run\n` +
        `npm run update:wa-js -- --work-dir "${directory}"`
    );
  }
}

function build(directory) {
  // The packages need no install scripts, and WA-JS's own "prepare" would build twice.
  run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], directory);
  run('npm', ['run', 'build:prd'], directory);
  const bundle = join(directory, 'dist/wppconnect-wa.js');
  const notices = `${bundle}.LICENSE.txt`;
  run(process.execPath, ['--check', bundle], directory);
  if (!existsSync(notices)) throw new Error(`The build has no license notices: ${notices}`);
  return { bundle, notices };
}

function verify(record, output) {
  const actual = { bundle: sha256(output.bundle), notices: sha256(output.notices) };
  for (const name of Object.keys(actual)) {
    if (actual[name] !== record.sha256[name]) {
      throw new Error(`The rebuilt ${name} is ${actual[name]}, but source.json records ${record.sha256[name]}`);
    }
  }
  console.info(`WA-JS ${record.version} (${record.commit}) rebuilds to the recorded files.`);
}

function save(record, directory, output) {
  const commit = git(directory, ['rev-parse', 'HEAD~1'], { capture: true }).trim();
  const changes = git(directory, ['diff', '--binary', '--full-index', 'HEAD~1', 'HEAD'], { capture: true });
  writeFileSync(paths.changes, changes);
  copyFileSync(output.bundle, paths.bundle);
  copyFileSync(output.notices, paths.notices);
  copyFileSync(join(directory, 'LICENSE'), paths.license);
  const { version } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  const next = {
    repository: record.repository,
    commit,
    version,
    sha256: Object.fromEntries(
      ['bundle', 'notices', 'changes', 'license'].map((name) => [name, sha256(paths[name])])
    ),
  };
  writeFileSync(paths.record, `${JSON.stringify(next, null, 2)}\n`);
  console.info(`content/wapro.js is now WA-JS ${version} (${commit}) with the WAPro changes.`);
}

function main() {
  const { values } = parseArgs({
    options: {
      ref: { type: 'string', default: 'main' },
      verify: { type: 'boolean', default: false },
      'work-dir': { type: 'string' },
    },
  });
  const record = readRecord();
  if (!values.verify && git(extensionDirectory, ['branch', '--show-current'], { capture: true }).trim() === 'main') {
    throw new Error('Run this on a task branch in a worktree, not on main.');
  }

  const own = !values['work-dir'];
  const directory = own ? mkdtempSync(join(tmpdir(), 'wapro-wa-js-')) : resolve(values['work-dir']);
  if (own) {
    // On failure the directory stays, so that a conflict or a build error can be examined.
    prepareSource(directory, record, values.verify ? record.commit : values.ref);
  } else if (git(directory, ['status', '--porcelain'], { capture: true }).trim()) {
    throw new Error(`Commit the changes in ${directory} first.`);
  }

  const output = build(directory);
  if (values.verify) verify(record, output);
  else save(record, directory, output);
  if (own) rmSync(directory, { recursive: true, force: true });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
