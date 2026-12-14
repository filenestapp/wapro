import {
  existsSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import path from 'node:path';

const platformOutputRules = {
  mac: {
    artifactToken: 'mac',
    metadataNames: new Set(['latest-mac.yml']),
    unpackedDirectoryPattern: /^mac(?:-|$)/,
  },
  windows: {
    artifactToken: 'win',
    metadataNames: new Set(['latest.yml']),
    unpackedDirectoryPattern: /^win(?:-|$)/,
  },
  linux: {
    artifactToken: 'linux',
    metadataNames: new Set(['latest-linux.yml']),
    unpackedDirectoryPattern: /^linux(?:-|$)/,
  },
};

export function cleanReleaseOutput({
  outputDirectory,
  platform,
  productName,
  removeArtifacts = true,
  removeUnpackedDirectories = true,
}) {
  const rule = platformOutputRules[platform];
  if (!rule) {
    throw new Error(`Unsupported cleanup platform: ${platform}`);
  }
  if (!existsSync(outputDirectory)) {
    return [];
  }

  const artifactPrefix = `${productName}-`;
  const platformTokenPattern = new RegExp(
    `-${escapeRegExp(rule.artifactToken)}(?:-|\\.)`
  );
  const removedPaths = [];

  for (const entry of readdirSync(outputDirectory, { withFileTypes: true })) {
    const isUnpackedDirectory =
      entry.isDirectory() &&
      rule.unpackedDirectoryPattern.test(entry.name);
    const isPlatformMetadata =
      entry.isFile() &&
      rule.metadataNames.has(entry.name);
    const isPlatformArtifact =
      entry.isFile() &&
      entry.name.startsWith(artifactPrefix) &&
      platformTokenPattern.test(entry.name);

    const shouldRemove =
      (removeUnpackedDirectories && isUnpackedDirectory) ||
      (removeArtifacts && (isPlatformMetadata || isPlatformArtifact));
    if (!shouldRemove) {
      continue;
    }

    const entryPath = path.join(outputDirectory, entry.name);
    rmSync(entryPath, { recursive: true, force: true });
    removedPaths.push(entryPath);
  }

  return removedPaths;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
