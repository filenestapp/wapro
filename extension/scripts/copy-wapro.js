#!/usr/bin/env node

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyWaJsBundle, resolveWaJsSource } from './wa-js-source.mjs';

const source = resolveWaJsSource();
copyWaJsBundle(source, resolve(fileURLToPath(import.meta.url), '../../dist/content'));
console.info(`Copied the ${source.kind} WA-JS bundle to dist/content/wapro.js`);
