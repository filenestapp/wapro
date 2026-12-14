import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveWaJsSource, syncFallbackWaJsBundle } from './wa-js-source.mjs';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const extensionDirectory = resolve(scriptDirectory, '..');
const distributionDirectory = resolve(extensionDirectory, 'dist');
const developmentWaJsDirectory = resolve(distributionDirectory, 'wapro');
const developmentBundlePath = resolve(developmentWaJsDirectory, 'wapro.js');
const developmentManifestPath = resolve(distributionDirectory, 'manifest.json');

const source = resolveWaJsSource();
const fallbackUpdated = syncFallbackWaJsBundle(source);
rmSync(developmentManifestPath, { force: true });
copyFileSync(resolve(extensionDirectory, 'manifest.json'), developmentManifestPath);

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
