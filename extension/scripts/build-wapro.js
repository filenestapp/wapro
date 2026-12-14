#!/usr/bin/env node

import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  resolveLocalWaJsProject,
  resolveWaJsSource,
  syncFallbackWaJsBundle,
} from './wa-js-source.mjs';

const isDevelopment = process.argv.includes('--dev');
const buildScript = isDevelopment ? 'build:dev' : 'build:prd';
const localProject = resolveLocalWaJsProject({ buildScript });

if (!localProject) {
  resolveWaJsSource();
  console.info(
    'Local WA-JS source is unavailable; skipping compilation and using the checked-in WA-JS bundle.'
  );
  process.exit(0);
}

const {
  distDirectory: waJsDistDirectory,
  packageMetadata,
  projectDirectory: waJsProjectDirectory,
} = localProject;

console.info(
  `Building local WA-JS ${packageMetadata.version} with npm run ${buildScript}`
);

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const result = spawnSync(npmCommand, ['run', buildScript], {
  cwd: waJsProjectDirectory,
  env: process.env,
  stdio: 'inherit',
});

if (result.error) {
  throw result.error;
}
if (result.status !== 0) {
  throw new Error(
    `Local WA-JS build exited with status ${result.status}`
  );
}

const outputFile = resolve(waJsDistDirectory, 'wppconnect-wa.js');
if (!existsSync(outputFile)) {
  throw new Error(`Local WA-JS build output is missing: ${outputFile}`);
}

console.info(`Built local WA-JS output at ${outputFile}`);
syncFallbackWaJsBundle(resolveWaJsSource());
console.info('Updated the checked-in WA-JS fallback bundle.');
