#!/usr/bin/env node

import { existsSync, copyFileSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { resolveWaJsSource, syncFallbackWaJsBundle } from './wa-js-source.mjs';

const __dirname = dirname(new URL(import.meta.url).pathname);

// Get environment from command line arguments, NODE_ENV, or default to development
const isDev = process.argv.includes('--dev') || (!process.argv.includes('--prod') && process.env.NODE_ENV !== 'production');

const targetFile = resolve(__dirname, '../dist/content/wapro.js');
const targetLicenseFile = resolve(
  __dirname,
  '../dist/content/wppconnect-wa.js.LICENSE.txt'
);

console.log(`Building in ${isDev ? 'development' : 'production'} mode`);
try {
  const source = resolveWaJsSource();
  const fallbackUpdated = syncFallbackWaJsBundle(source);
  if (fallbackUpdated) {
    console.log('Updated content/wapro.js from the local WA-JS build.');
  }
  console.log(
    `Copying the ${source.kind} ${isDev ? 'development' : 'production'} ` +
      'WA-JS bundle to dist/content/wapro.js'
  );

  // Create target directory if it doesn't exist
  const targetDir = dirname(targetFile);
  if (!existsSync(targetDir)) {
    mkdirSync(targetDir, {recursive: true});
  }

  copyFileSync(source.bundlePath, targetFile);
  if (source.licensePath && existsSync(source.licensePath)) {
    copyFileSync(source.licensePath, targetLicenseFile);
  }

  console.log('Successfully copied the WA-JS bundle.');
} catch (error) {
  console.error('Unable to copy the WA-JS bundle:', error.message);
  process.exit(1);
}
