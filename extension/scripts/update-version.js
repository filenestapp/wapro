import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Read arguments: node update-version.js development
const args = process.argv.slice(2);
const mode = args[0] || 'development';
const shouldIncrement = mode === 'production' && !args.includes('--no-increment');

// Read manifest.json to get version
const manifestJsonPath = path.join(__dirname, '../manifest.json');
const manifestJson = JSON.parse(fs.readFileSync(manifestJsonPath, 'utf-8'));

let currentVersion = manifestJson.version;

// Production release builds increment the patch version unless explicitly disabled.
if (shouldIncrement) {
  const versionParts = currentVersion.split('.').map(Number);

  if (versionParts.length === 3) {
    // Increment PATCH version (third number)
    versionParts[2] += 1;
    currentVersion = versionParts.join('.');

    // Update manifest.json version
    manifestJson.version = currentVersion;
    fs.writeFileSync(manifestJsonPath, JSON.stringify(manifestJson, null, 2));

    // Keep the development and production manifests on the same release version.
    const manifestProdJsonPath = path.join(__dirname, '../manifest.json.prod');
    const manifestProdJson = JSON.parse(fs.readFileSync(manifestProdJsonPath, 'utf-8'));
    manifestProdJson.version = currentVersion;
    fs.writeFileSync(manifestProdJsonPath, JSON.stringify(manifestProdJson, null, 2));

    console.log(`✓ Manifest version incremented to ${currentVersion}`);
    console.log(`✓ Updated manifest.json and manifest.json.prod`);
  } else {
    console.warn(`⚠ Invalid version format: ${currentVersion}. Expected MAJOR.MINOR.PATCH`);
  }
}

// Read version.json
const versionJsonPath = path.join(__dirname, '../version.json');
const versionJson = JSON.parse(fs.readFileSync(versionJsonPath, 'utf-8'));

// Update version from manifest
versionJson.version = currentVersion;

// Add build time
versionJson.buildTime = new Date().toISOString();

// Add the build environment.
versionJson.environment = mode;

// Write updated version.json
fs.writeFileSync(versionJsonPath, JSON.stringify(versionJson, null, 2));

// Also copy to dist folder
const distVersionPath = path.join(__dirname, '../dist/version.json');
fs.mkdirSync(path.dirname(distVersionPath), { recursive: true });
fs.writeFileSync(distVersionPath, JSON.stringify(versionJson, null, 2));

console.log(`✓ Version updated to ${versionJson.version}`);
console.log(`✓ Build time: ${versionJson.buildTime}`);
console.log(`✓ Environment: ${versionJson.environment}`);
