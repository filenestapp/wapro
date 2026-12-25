// Writes dist/version.json, which the settings page shows. Builds never change the version:
// release-version.mjs does that before a release.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const environment = process.argv[2] === 'production' ? 'production' : 'development';
const manifestPath = new URL(
  environment === 'production' ? '../manifest.json.prod' : '../manifest.json',
  import.meta.url
);
const { version } = JSON.parse(readFileSync(manifestPath, 'utf8'));
const metadata = { version, buildTime: new Date().toISOString(), environment };
const output = new URL('../dist/version.json', import.meta.url);

mkdirSync(new URL('.', output), { recursive: true });
writeFileSync(output, `${JSON.stringify(metadata, null, 2)}\n`);
console.info(`Wrote ${fileURLToPath(output)}: ${version} (${environment}, ${metadata.buildTime})`);
