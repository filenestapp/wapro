import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyEndpointHosts } from './apply-endpoint-hosts.mjs';
import { loadBuildEnv, resolveEndpoints } from './endpoint-config.mjs';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const extensionDirectory = path.resolve(scriptDirectory, '..');
const templatePath = path.join(
  extensionDirectory,
  'manifest.desktop.json'
);
const productionManifestPath = path.join(
  extensionDirectory,
  'manifest.json.prod'
);
const outputPath = path.join(extensionDirectory, 'dist/manifest.json');
const mode = process.argv[2] === 'development'
  ? 'development'
  : 'production';
const sourceManifestPath = mode === 'development'
  ? path.join(extensionDirectory, 'manifest.json')
  : productionManifestPath;

const [templateSource, sourceManifestSource] = await Promise.all([
  readFile(templatePath, 'utf8'),
  readFile(sourceManifestPath, 'utf8'),
]);

const desktopManifest = JSON.parse(templateSource);
const sourceManifest = JSON.parse(sourceManifestSource);

desktopManifest.version = sourceManifest.version;
desktopManifest.name = mode === 'development'
  ? 'WA Pro Desktop Integration (Development)'
  : 'WA Pro Desktop Integration';

const endpoints = resolveEndpoints(loadBuildEnv(mode, extensionDirectory), mode === 'development');

await writeFile(
  outputPath,
  `${JSON.stringify(applyEndpointHosts(desktopManifest, endpoints), null, 2)}\n`,
  'utf8'
);

await copyFile(
  path.join(extensionDirectory, 'version.json'),
  path.join(extensionDirectory, 'dist/version.json')
);

console.info(
  `Prepared Electron desktop ${mode} manifest ${desktopManifest.version} at ${outputPath}`
);
