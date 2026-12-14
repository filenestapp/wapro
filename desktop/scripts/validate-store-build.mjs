import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const identityNamePattern = /^[A-Za-z0-9][A-Za-z0-9.-]{2,49}$/;
const applicationIdPattern = /^[A-Za-z0-9][A-Za-z0-9.-]{0,63}$/;
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const storeIdentityPath = path.resolve(
  scriptDirectory,
  '../store-identity.json'
);

export function loadStoreBuildConfiguration(environment = process.env) {
  const storedIdentity = JSON.parse(
    readFileSync(storeIdentityPath, 'utf8')
  );

  return validateStoreBuildEnvironment({
    WA_PRO_STORE_APPLICATION_ID:
      environment.WA_PRO_STORE_APPLICATION_ID ??
      storedIdentity.applicationId,
    WA_PRO_STORE_DISPLAY_NAME:
      environment.WA_PRO_STORE_DISPLAY_NAME ?? storedIdentity.displayName,
    WA_PRO_STORE_IDENTITY_NAME:
      environment.WA_PRO_STORE_IDENTITY_NAME ?? storedIdentity.identityName,
    WA_PRO_STORE_PUBLISHER:
      environment.WA_PRO_STORE_PUBLISHER ?? storedIdentity.publisher,
    WA_PRO_STORE_PUBLISHER_DISPLAY_NAME:
      environment.WA_PRO_STORE_PUBLISHER_DISPLAY_NAME ??
      storedIdentity.publisherDisplayName,
  });
}

export function validateStoreBuildEnvironment(environment = process.env) {
  const identityName = readRequiredValue(
    environment,
    'WA_PRO_STORE_IDENTITY_NAME'
  );
  const publisher = readRequiredValue(environment, 'WA_PRO_STORE_PUBLISHER');
  const publisherDisplayName = readRequiredValue(
    environment,
    'WA_PRO_STORE_PUBLISHER_DISPLAY_NAME'
  );
  const displayName = readRequiredValue(
    environment,
    'WA_PRO_STORE_DISPLAY_NAME'
  );
  const applicationId =
    environment.WA_PRO_STORE_APPLICATION_ID?.trim() || 'WAPro';

  if (!identityNamePattern.test(identityName)) {
    throw new Error(
      'WA_PRO_STORE_IDENTITY_NAME must contain 3-50 letters, numbers, ' +
        'periods, or hyphens and must start with a letter or number.'
    );
  }

  if (!/(?:^|,)\s*CN\s*=/i.test(publisher) || /[\r\n]/.test(publisher)) {
    throw new Error(
      'WA_PRO_STORE_PUBLISHER must be the exact distinguished name from ' +
        'Partner Center and include a CN attribute.'
    );
  }

  if (publisherDisplayName.length > 256 || /[\r\n]/.test(publisherDisplayName)) {
    throw new Error(
      'WA_PRO_STORE_PUBLISHER_DISPLAY_NAME must be a single line with no ' +
        'more than 256 characters.'
    );
  }

  if (displayName.length > 256 || /[\r\n]/.test(displayName)) {
    throw new Error(
      'WA_PRO_STORE_DISPLAY_NAME must be a single line with no more than ' +
        '256 characters.'
    );
  }

  if (!applicationIdPattern.test(applicationId)) {
    throw new Error(
      'WA_PRO_STORE_APPLICATION_ID must contain 1-64 letters, numbers, ' +
        'periods, or hyphens and must start with a letter or number.'
    );
  }

  return {
    applicationId,
    displayName,
    identityName,
    publisher,
    publisherDisplayName,
  };
}

function readRequiredValue(environment, name) {
  const value = environment[name]?.trim();
  if (!value) {
    throw new Error(
      `${name} is required. Copy its exact value from the Microsoft Store ` +
        'product identity page in Partner Center.'
    );
  }
  return value;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const configuration = loadStoreBuildConfiguration();
  console.info(
    'Microsoft Store identity is configured for ' +
      `${configuration.displayName} / ${configuration.identityName} ` +
      `(${configuration.applicationId}).`
  );
}
