import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDevelopmentManifest } from './development-manifest.mjs';
import { loadBuildEnv, resolveEndpoints } from './endpoint-config.mjs';
import { resolveWaJsSource, syncFallbackWaJsBundle } from './wa-js-source.mjs';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const extensionDirectory = resolve(scriptDirectory, '..');
const distributionDirectory = resolve(extensionDirectory, 'dist');
const developmentWaJsDirectory = resolve(distributionDirectory, 'wapro');
const developmentBundlePath = resolve(developmentWaJsDirectory, 'wapro.js');
const developmentManifestPath = resolve(distributionDirectory, 'manifest.json');

const source = resolveWaJsSource();
const fallbackUpdated = syncFallbackWaJsBundle(source);
const readManifest = (name) => JSON.parse(readFileSync(resolve(extensionDirectory, name), 'utf8'));
const developmentManifest = createDevelopmentManifest(
  readManifest('manifest.json'),
  readManifest('manifest.desktop.json'),
  resolveEndpoints(loadBuildEnv('development', extensionDirectory), true)
);
writeFileSync(developmentManifestPath, `${JSON.stringify(developmentManifest, null, 2)}\n`, 'utf8');

mkdirSync(developmentWaJsDirectory, { recursive: true });
copyFileSync(source.bundlePath, developmentBundlePath);
if (source.licensePath && existsSync(source.licensePath)) {
  copyFileSync(
    source.licensePath,
    resolve(developmentWaJsDirectory, 'wppconnect-wa.js.LICENSE.txt')
  );
}

console.info(
  `Prepared the ${source.kind} WA-JS bundle for the development extension` +
    (fallbackUpdated ? ' and updated content/wapro.js.' : '.')
);
