import { parse as parseYAML } from 'yaml';
import { normalizePlatform } from './build-configuration.mjs';

export const updateMetadataNames = {
  mac: 'latest-mac.yml',
  windows: 'latest.yml',
  linux: 'latest-linux.yml',
};

const releaseVersion = /^\d+\.\d+\.\d+$/;

export function isNewerVersion(version, published) {
  const parse = (value) => {
    if (!releaseVersion.test(value)) {
      throw new Error(`A release version must use MAJOR.MINOR.PATCH: ${value}`);
    }
    return value.split('.').map(Number);
  };
  const previous = parse(published);
  const difference = parse(version)
    .map((part, index) => part - previous[index])
    .find((value) => value !== 0);
  return difference > 0;
}

// Installed apps ignore an update that is not newer, so such a release would reach nobody.
export async function assertNewerThanPublished({ updateUrl, targetPlatform, version }) {
  if (!updateUrl?.trim()) {
    throw new Error('WA_PRO_UPDATE_URL is required to compare the version with the published one.');
  }
  const metadataName = updateMetadataNames[normalizePlatform(targetPlatform)];
  const feed = new URL(metadataName, `${updateUrl.trim().replace(/\/+$/, '')}/`);
  const response = await fetch(feed, { signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) {
    console.warn(
      `WARNING: ${feed.href} returned 404, so ${version} was not compared with a published version. ` +
        'This is expected only for the first release of a platform.'
    );
    return;
  }
  if (!response.ok) {
    throw new Error(`Unable to read the published version from ${feed.href}: ${response.status}`);
  }
  let published;
  try {
    published = parseYAML(await response.text())?.version;
  } catch {
    published = undefined;
  }
  if (!releaseVersion.test(published)) {
    throw new Error(`${feed.href} returned no update metadata with a MAJOR.MINOR.PATCH version.`);
  }
  if (!isNewerVersion(version, published)) {
    throw new Error(
      `Version ${version} is not newer than the published ${published}. Set the next version with ` +
        '"npm --prefix ../extension run release:version -- patch" in a pull request first.'
    );
  }
}
