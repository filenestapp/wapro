import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { normalizePlatform } from './build-configuration.mjs';
import { assertNewerThanPublished } from './published-version.mjs';

export function validateUpdateReleaseEnvironment({
  environment = process.env,
  requirePublishing = false,
  targetPlatform = process.platform,
} = {}) {
  const platform = normalizePlatform(targetPlatform);
  const updaterUrl = environment.WA_PRO_UPDATE_URL?.trim();
  if (!updaterUrl) {
    throw new Error(
      'WA_PRO_UPDATE_URL is required to build an automatic-update release.'
    );
  }

  const parsedUpdaterUrl = new URL(updaterUrl);
  if (parsedUpdaterUrl.protocol !== 'https:') {
    throw new Error('WA_PRO_UPDATE_URL must use HTTPS.');
  }

  if (requirePublishing) {
    const updateAPIURL = environment.WA_PRO_UPDATE_API_URL?.trim();
    const updateAPIKey = environment.WA_PRO_UPDATE_API_KEY?.trim();
    if (!updateAPIURL) {
      throw new Error(
        'WA_PRO_UPDATE_API_URL is required to upload an update release.'
      );
    }
    if (new URL(updateAPIURL).protocol !== 'https:') {
      throw new Error('WA_PRO_UPDATE_API_URL must use HTTPS.');
    }
    if (!updateAPIKey) {
      throw new Error(
        'WA_PRO_UPDATE_API_KEY is required to upload an update release.'
      );
    }
  }

  if (platform === 'windows') {
    const allowsUnsignedUpdate =
      environment.WA_PRO_ALLOW_UNSIGNED_WINDOWS_UPDATE === '1';
    if (!environment.WIN_CSC_LINK?.trim() && !allowsUnsignedUpdate) {
      throw new Error(
        'WIN_CSC_LINK is required for signed Windows automatic-update ' +
          'releases. Set WA_PRO_ALLOW_UNSIGNED_WINDOWS_UPDATE=1 only for an ' +
          'explicitly approved unsigned release.'
      );
    }
    if (allowsUnsignedUpdate && !environment.WIN_CSC_LINK?.trim()) {
      console.warn(
        'Building an unsigned Windows automatic-update release. Windows ' +
          'SmartScreen may warn or block installation.'
      );
    }
    return parsedUpdaterUrl.href;
  }

  if (platform !== 'mac') {
    return parsedUpdaterUrl.href;
  }

  validateMacNotarizationCredentials(environment);
  if (process.platform !== 'darwin') {
    throw new Error(
      'Signed macOS automatic-update releases must be built on macOS.'
    );
  }

  const configuredIdentity = environment.CSC_NAME?.trim();
  if (
    configuredIdentity &&
    !configuredIdentity.includes('Developer ID Application')
  ) {
    throw new Error(
      'CSC_NAME must select a Developer ID Application identity for macOS update releases.'
    );
  }

  if (environment.CSC_LINK || configuredIdentity) {
    return parsedUpdaterUrl.href;
  }

  const availableIdentities = execFileSync(
    'security',
    ['find-identity', '-v', '-p', 'codesigning'],
    { encoding: 'utf8' }
  );
  if (!availableIdentities.includes('Developer ID Application')) {
    throw new Error(
      'A Developer ID Application certificate is required for macOS update releases.'
    );
  }

  return parsedUpdaterUrl.href;
}

export async function assertPublishableVersion(updateUrl, targetPlatform = process.platform) {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  await assertNewerThanPublished({ updateUrl, targetPlatform, version });
}

function validateMacNotarizationCredentials(environment) {
  const credentialSets = [
    {
      name: 'Apple ID',
      variables: [
        'APPLE_ID',
        'APPLE_APP_SPECIFIC_PASSWORD',
        'APPLE_TEAM_ID',
      ],
    },
    {
      name: 'App Store Connect API key',
      variables: [
        'APPLE_API_KEY',
        'APPLE_API_KEY_ID',
        'APPLE_API_ISSUER',
      ],
    },
    {
      name: 'notarytool Keychain profile',
      variables: ['APPLE_KEYCHAIN_PROFILE', 'APPLE_KEYCHAIN'],
    },
  ];

  for (const credentialSet of credentialSets) {
    const configuredVariables = credentialSet.variables.filter((name) => {
      return environment[name]?.trim();
    });
    if (configuredVariables.length === credentialSet.variables.length) {
      return;
    }
    if (configuredVariables.length > 0) {
      const missingVariables = credentialSet.variables.filter((name) => {
        return !environment[name]?.trim();
      });
      throw new Error(
        `Incomplete ${credentialSet.name} notarization credentials. ` +
          `Missing: ${missingVariables.join(', ')}.`
      );
    }
  }

  throw new Error(
    'macOS automatic-update releases require notarization credentials. ' +
      'Configure APPLE_KEYCHAIN_PROFILE with APPLE_KEYCHAIN, APPLE_ID with ' +
      'APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID, or an App Store ' +
      'Connect API key.'
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const platformArgument = process.argv.find((argument) =>
    argument.startsWith('--platform=')
  );
  const requirePublishing = !process.argv.includes('--build-only');
  const targetPlatform = platformArgument?.slice('--platform='.length);
  const updateUrl = validateUpdateReleaseEnvironment({ requirePublishing, targetPlatform });
  if (requirePublishing) {
    await assertPublishableVersion(updateUrl, targetPlatform);
  }
  console.info(`Validated the production update feed at ${updateUrl}`);
}
