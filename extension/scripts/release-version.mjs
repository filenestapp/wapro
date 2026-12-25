// Sets the version of the next release in the extension and the desktop app.
// Usage: npm run release:version -- patch|minor|major|MAJOR.MINOR.PATCH

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repository = resolve(fileURLToPath(import.meta.url), '../../..');
export const versionFiles = [
  'extension/manifest.json',
  'extension/manifest.json.prod',
  'desktop/package.json',
  'desktop/package-lock.json',
];

const parse = (version) => {
  // The Chrome Web Store accepts numbers up to 65535 without leading zeros.
  const parts = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version)?.slice(1).map(Number);
  return parts?.every((part) => part <= 65535) ? parts : null;
};

export function nextVersion(current, change) {
  const [major, minor, patch] = parse(current);
  const next = {
    major: `${major + 1}.0.0`,
    minor: `${major}.${minor + 1}.0`,
    patch: `${major}.${minor}.${patch + 1}`,
  }[change] ?? change;
  const parts = parse(next ?? '');
  if (!parts) {
    throw new Error('Pass patch, minor, major or a version such as 1.2.3.');
  }
  // Stores and the desktop updater ignore a version that is not newer.
  const difference = [parts[0] - major, parts[1] - minor, parts[2] - patch].find((value) => value !== 0) ?? 0;
  if (difference <= 0) {
    throw new Error(`${next} is not newer than ${current}.`);
  }
  return next;
}

export function setVersion(change, root = repository) {
  const files = versionFiles.map((name) => {
    const path = resolve(root, name);
    const source = readFileSync(path, 'utf8');
    return { name, path, source, content: JSON.parse(source) };
  });
  const current = files[0].content.version;
  const different = files.filter(({ content }) => content.version !== current);
  if (different.length > 0) {
    throw new Error(`These files are not at ${current}: ${different.map(({ name }) => name).join(', ')}`);
  }

  const next = nextVersion(current, change);
  for (const { path, source, content } of files) {
    content.version = next;
    if (content.packages) content.packages[''].version = next;
    writeFileSync(path, JSON.stringify(content, null, 2) + (source.endsWith('\n') ? '\n' : ''));
  }
  return { current, next };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { current, next } = setVersion(process.argv[2]);
    console.info(`Changed the version from ${current} to ${next} in ${versionFiles.join(', ')}.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
