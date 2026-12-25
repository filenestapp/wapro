import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  statSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYAML } from 'yaml';
import { normalizePlatform } from './build-configuration.mjs';
import { assertNewerThanPublished, updateMetadataNames } from './published-version.mjs';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(scriptDirectory, '..');
const releaseDirectory = process.env.WA_PRO_UPDATE_RELEASE_DIR
  ? path.resolve(process.env.WA_PRO_UPDATE_RELEASE_DIR)
  : path.join(desktopDirectory, 'release/prod');
const packageJson = JSON.parse(
  await readFile(path.join(desktopDirectory, 'package.json'), 'utf8')
);

const platformArgument = process.argv.find((argument) =>
  argument.startsWith('--platform=')
);
const targetPlatform = normalizePlatform(
  platformArgument?.slice('--platform='.length) ||
    process.env.WA_PRO_UPDATE_PLATFORM ||
    process.platform
);
const platformConfiguration = {
  mac: {
    apiPlatform: 'mac',
    metadataName: updateMetadataNames.mac,
  },
  windows: {
    apiPlatform: 'windows',
    metadataName: updateMetadataNames.windows,
  },
  linux: {
    apiPlatform: 'linux',
    metadataName: updateMetadataNames.linux,
  },
}[targetPlatform];

if (!platformConfiguration) {
  throw new Error(`Unsupported update publishing platform: ${targetPlatform}`);
}

const apiBaseURL = normalizeAPIBaseURL(
  process.env.WA_PRO_UPDATE_API_URL
);
const apiKey = process.env.WA_PRO_UPDATE_API_KEY?.trim();
const channel = process.env.WA_PRO_UPDATE_CHANNEL?.trim() || 'stable';
if (!apiKey) {
  throw new Error('WA_PRO_UPDATE_API_KEY is required to publish updates.');
}
if (!['stable', 'beta'].includes(channel)) {
  throw new Error('WA_PRO_UPDATE_CHANNEL must be stable or beta.');
}

const metadataPath = path.join(
  releaseDirectory,
  platformConfiguration.metadataName
);
const metadata = parseYAML(await readFile(metadataPath, 'utf8'));
if (metadata.version !== packageJson.version) {
  throw new Error(
    `Update metadata version ${metadata.version} does not match desktop version ${packageJson.version}.`
  );
}

await assertNewerThanPublished({
  updateUrl: process.env.WA_PRO_UPDATE_URL,
  targetPlatform,
  version: packageJson.version,
});

const metadataFilenames = new Set(
  (metadata.files || []).map((file) => validateLocalFilename(file.url))
);
const primaryArtifact = validateLocalFilename(metadata.path);
if (!metadataFilenames.has(primaryArtifact)) {
  throw new Error('The primary update artifact is missing from metadata.files.');
}

const uploadFilenames = new Set(metadataFilenames);
for (const filename of metadataFilenames) {
  const blockmapName = `${filename}.blockmap`;
  if (existsSync(path.join(releaseDirectory, blockmapName))) {
    uploadFilenames.add(blockmapName);
  }
}

const artifacts = [];
for (const filename of uploadFilenames) {
  const filePath = path.join(releaseDirectory, filename);
  if (!existsSync(filePath)) {
    throw new Error(`Release artifact does not exist: ${filePath}`);
  }
  const fileSize = statSync(filePath).size;
  const digests = await calculateDigests(filePath);
  artifacts.push({
    name: filename,
    size: fileSize,
    sha512: digests.sha512,
    md5: digests.md5,
    contentType: contentTypeForFilename(filename),
    includeInMetadata: metadataFilenames.has(filename),
  });
}

const release = {
  channel,
  version: packageJson.version,
  platform: platformConfiguration.apiPlatform,
  releaseDate: metadata.releaseDate || new Date().toISOString(),
  primaryArtifact,
  releaseNotes: process.env.WA_PRO_RELEASE_NOTES?.trim() || '',
  artifacts,
};

const prepared = await requestJSON(`${apiBaseURL}/releases`, {
  method: 'POST',
  body: release,
});

for (const upload of prepared.uploads) {
  const filePath = path.join(
    releaseDirectory,
    validateLocalFilename(upload.name)
  );
  const fileSize = statSync(filePath).size;
  const response = await fetch(upload.url, {
    method: 'PUT',
    headers: {
      ...upload.headers,
      'Content-Length': String(fileSize),
    },
    body: createReadStream(filePath),
    duplex: 'half',
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `R2 upload failed for ${upload.name}: ${response.status} ${body.slice(0, 500)}`
    );
  }
  console.info(`Uploaded ${upload.name} to R2.`);
}

const published = await requestJSON(
  `${apiBaseURL}/releases/${encodeURIComponent(packageJson.version)}/publish`,
  {
    method: 'POST',
    body: prepared.release,
  }
);

console.info(
  `Published WA Pro ${published.version} to the ${published.channel} update channel.`
);

function normalizeAPIBaseURL(rawURL) {
  if (!rawURL?.trim()) {
    throw new Error(
      'WA_PRO_UPDATE_API_URL is required to publish updates.'
    );
  }
  const parsedURL = new URL(rawURL.trim());
  const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(
    parsedURL.hostname
  );
  if (parsedURL.protocol !== 'https:' && !isLoopback) {
    throw new Error('WA_PRO_UPDATE_API_URL must use HTTPS.');
  }
  return parsedURL.href.replace(/\/+$/, '');
}

function validateLocalFilename(rawFilename) {
  if (typeof rawFilename !== 'string') {
    throw new Error('Update metadata contains an invalid filename.');
  }
  const filename = rawFilename.trim();
  if (
    !filename ||
    filename !== path.basename(filename) ||
    filename.includes('/') ||
    filename.includes('\\')
  ) {
    throw new Error(`Unsafe update artifact filename: ${filename}`);
  }
  return filename;
}

function contentTypeForFilename(filename) {
  if (filename.endsWith('.zip')) {
    return 'application/zip';
  }
  if (filename.endsWith('.dmg')) {
    return 'application/x-apple-diskimage';
  }
  if (filename.endsWith('.exe')) {
    return 'application/vnd.microsoft.portable-executable';
  }
  if (filename.endsWith('.yml')) {
    return 'application/yaml';
  }
  return 'application/octet-stream';
}

async function calculateDigests(filePath) {
  const sha512 = createHash('sha512');
  const md5 = createHash('md5');
  for await (const chunk of createReadStream(filePath)) {
    sha512.update(chunk);
    md5.update(chunk);
  }
  return {
    sha512: sha512.digest('base64'),
    md5: md5.digest('base64'),
  };
}

async function requestJSON(url, { method, body }) {
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-API-Key': apiKey,
    },
    body: JSON.stringify(body),
  });
  const responseBody = await response.text();
  let payload;
  try {
    payload = JSON.parse(responseBody);
  } catch {
    throw new Error(
      `Update API returned invalid JSON: ${response.status} ${responseBody.slice(0, 500)}`
    );
  }
  if (!response.ok || payload.code !== 0) {
    throw new Error(
      `Update API request failed: ${response.status} ${payload.message || responseBody}`
    );
  }
  return payload.data;
}
