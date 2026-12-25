import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDevelopmentManifest } from './development-manifest.mjs';
import { loadBuildEnv, resolveEndpoints } from './endpoint-config.mjs';
import { copyWaJsBundle, resolveWaJsSource } from './wa-js-source.mjs';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const extensionDirectory = resolve(scriptDirectory, '..');
const distributionDirectory = resolve(extensionDirectory, 'dist');
const developmentWaJsDirectory = resolve(distributionDirectory, 'wapro');
const developmentManifestPath = resolve(distributionDirectory, 'manifest.json');

const source = resolveWaJsSource();
const readManifest = (name) => JSON.parse(readFileSync(resolve(extensionDirectory, name), 'utf8'));
const developmentManifest = createDevelopmentManifest(
  readManifest('manifest.json'),
  readManifest('manifest.desktop.json'),
  resolveEndpoints(loadBuildEnv('development', extensionDirectory), true)
);
writeFileSync(developmentManifestPath, `${JSON.stringify(developmentManifest, null, 2)}\n`, 'utf8');

copyWaJsBundle(source, developmentWaJsDirectory);

console.info(`Prepared the ${source.kind} WA-JS bundle for the development extension.`);
