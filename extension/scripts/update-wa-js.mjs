#!/usr/bin/env node

// Rebuilds content/wapro.js from a WA-JS commit plus the WAPro changes and records its origin.
// See vendor/wa-js/README.md.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  packages: resolve(extensionDirectory, 'vendor/wa-js/THIRD-PARTY-LICENSES'),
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
  run('git', ['-c', 'user.name=WAPro', '-c', 'user.email=wapro@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], cwd, options);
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

// The published files of these packages contain their dependencies, so Webpack does not name those.
const packagesWithInlinedDependencies = ['compressorjs'];

/** The license texts of the packages that Webpack put into the bundle, some of which carry no notice in the code. */
function packageLicenses(directory, statsFile) {
  const names = new Set();
  const collect = (modules = []) => {
    for (const module of modules) {
      const name = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(module.name ?? '')?.[1];
      if (name) names.add(name);
      collect(module.modules);
    }
  };
  collect(JSON.parse(readFileSync(statsFile, 'utf8')).modules);
  if (names.size === 0) throw new Error('The build statistics name no packages.');
  for (const name of packagesWithInlinedDependencies.filter((entry) => names.has(entry))) {
    const { dependencies } = JSON.parse(readFileSync(join(directory, 'node_modules', name, 'package.json'), 'utf8'));
    for (const dependency of Object.keys(dependencies ?? {})) names.add(dependency);
  }

  const texts = [...names].sort().map((name) => {
    const packageDirectory = join(directory, 'node_modules', name);
    const { version, license } = JSON.parse(readFileSync(join(packageDirectory, 'package.json'), 'utf8'));
    const file = readdirSync(packageDirectory).find((entry) => /^licen[sc]e(\.|$)/i.test(entry));
    if (!file) throw new Error(`${name} ${version} is in the bundle but has no license file.`);
    const text = readFileSync(join(packageDirectory, file), 'utf8').replace(/\r\n/g, '\n').trim();
    return `${name} ${version} (${license})\n\n${text}\n`;
  });
  return texts.join(`\n${'-'.repeat(72)}\n\n`);
}

function build(directory) {
  // The packages need no install scripts, and WA-JS's own "prepare" would build twice.
  run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], directory);
  const stats = join(directory, 'dist/stats.json');
  mkdirSync(dirname(stats), { recursive: true });
  rmSync(stats, { force: true });
  if (!run('npm', ['run', 'build:prd', '--', `--json=${stats}`], directory, { allowFailure: true })) {
    // With --json, Webpack writes its errors to the file instead of the terminal.
    let errors = [];
    try {
      errors = JSON.parse(readFileSync(stats, 'utf8')).errors ?? [];
    } catch {
      // An interrupted build leaves no file or half of one.
    }
    const details = errors.map(({ moduleName, loc, message }) => `${moduleName ?? ''} ${loc ?? ''}\n${message}`.trim());
    throw new Error(['The WA-JS build failed.', ...details, `The sources are in ${directory}.`].join('\n\n'));
  }
  const bundle = join(directory, 'dist/wppconnect-wa.js');
  const notices = `${bundle}.LICENSE.txt`;
  run(process.execPath, ['--check', bundle], directory);
  if (!existsSync(notices)) throw new Error(`The build has no license notices: ${notices}`);
  const packages = join(directory, 'dist/THIRD-PARTY-LICENSES');
  writeFileSync(packages, packageLicenses(directory, stats));
  return { bundle, notices, packages };
}

function verify(record, output) {
  for (const [name, file] of Object.entries(output)) {
    if (sha256(file) !== record.sha256[name]) {
      throw new Error(`The rebuilt ${name} is ${sha256(file)}, but source.json records ${record.sha256[name]}`);
    }
  }
  console.info(`WA-JS ${record.version} (${record.commit}) rebuilds to the recorded files.`);
}

function save(record, directory, output) {
  const commit = git(directory, ['rev-parse', 'HEAD~1'], { capture: true }).trim();
  // Unlike "git diff", diff-tree ignores personal settings such as diff.noprefix.
  const changes = git(directory, ['diff-tree', '-p', '--binary', '--full-index', 'HEAD~1', 'HEAD'], { capture: true });
  writeFileSync(paths.changes, changes);
  for (const [name, file] of Object.entries(output)) copyFileSync(file, paths[name]);
  copyFileSync(join(directory, 'LICENSE'), paths.license);
  const { version } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  const next = {
    repository: record.repository,
    commit,
    version,
    sha256: Object.fromEntries(
      ['bundle', 'notices', 'packages', 'changes', 'license'].map((name) => [name, sha256(paths[name])])
    ),
  };
  writeFileSync(paths.record, `${JSON.stringify(next, null, 2)}\n`);
  console.info(`content/wapro.js is now WA-JS ${version} (${commit}) with the WAPro changes.`);
}

/** The parent of HEAD has to be a published WA-JS commit, so that source.json does not name a local one. */
function checkSingleCommit(directory, record) {
  const parent = git(directory, ['rev-parse', 'HEAD~1'], { capture: true }).trim();
  const probe = mkdtempSync(join(tmpdir(), 'wapro-wa-js-probe-'));
  try {
    git(probe, ['init', '--quiet']);
    if (!git(probe, ['fetch', '--quiet', '--depth=1', record.repository, parent], { allowFailure: true })) {
      throw new Error(
        `${parent}, the parent of HEAD in ${directory}, is not a WA-JS commit. ` +
          'Squash the WAPro changes into one commit on top of a WA-JS commit.'
      );
    }
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      ref: { type: 'string', default: 'main' },
      verify: { type: 'boolean', default: false },
      'work-dir': { type: 'string' },
    },
  });
  if (!values.ref || values.ref.startsWith('-')) {
    throw new Error(`Not a WA-JS branch, tag or commit: ${values.ref}`);
  }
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
  } else {
    checkSingleCommit(directory, record);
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
