import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const extensionDirectory = path.resolve(
  scriptDirectory,
  '../../extension/dist'
);
const manifestPath = path.join(extensionDirectory, 'manifest.json');
const expectedEnvironment = process.argv[2];

const [manifestSource, versionSource, desktopPackageSource] = await Promise.all([
  readFile(manifestPath, 'utf8'),
  readFile(path.join(extensionDirectory, 'version.json'), 'utf8'),
  readFile(path.resolve(scriptDirectory, '../package.json'), 'utf8'),
]);
const manifest = JSON.parse(manifestSource);
const versionMetadata = JSON.parse(versionSource);
const desktopPackage = JSON.parse(desktopPackageSource);

assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, versionMetadata.version);
assert.equal(desktopPackage.version, versionMetadata.version);
if (expectedEnvironment) {
  assert.equal(versionMetadata.environment, expectedEnvironment);
}
assert.equal(manifest.background, undefined);
assert.equal(manifest.action, undefined);
assert.match(manifest.key, /^MIIB/);
assert.ok(Array.isArray(manifest.content_scripts));
assert.ok(
  manifest.content_scripts.some((contentScript) => {
    return contentScript.matches?.includes('https://web.whatsapp.com/*');
  })
);
assert.ok(Array.isArray(manifest.web_accessible_resources));
assert.ok(
  manifest.web_accessible_resources.some((entry) => {
    return entry.resources?.includes('panel/index.html');
  })
);

const requiredFiles = [
  'content/content.js',
  'content/content.css',
  'content/wa-inject.js',
  'content/wapro.js',
  'panel/index.html',
  'panel/app.js',
  'panel/main.css',
  'version.json',
];

await Promise.all(
  requiredFiles.map((relativePath) => {
    return access(path.join(extensionDirectory, relativePath));
  })
);

console.info(
  `Verified WA Pro desktop ${versionMetadata.environment} extension ${manifest.version} at ${extensionDirectory}`
);
