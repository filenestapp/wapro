import assert from 'node:assert/strict';
import test from 'node:test';
import {
  loadStoreBuildConfiguration,
  validateStoreBuildEnvironment,
} from '../scripts/validate-store-build.mjs';

test('loads the checked-in WA Pro Desktop Store identity', () => {
  assert.deepEqual(loadStoreBuildConfiguration({}), {
    applicationId: 'WAPro',
    displayName: 'WA Pro Desktop',
    identityName: 'tensorshift.WAProDesktop',
    publisher: 'CN=9E6BBB71-8716-41E8-B40F-8E390E741BDB',
    publisherDisplayName: 'tensorshift',
  });
});

test('validates Microsoft Store package identity fields', () => {
  assert.deepEqual(
    validateStoreBuildEnvironment({
      WA_PRO_STORE_IDENTITY_NAME: 'ExampleCompany.WAPro',
      WA_PRO_STORE_PUBLISHER: 'CN=00000000-0000-0000-0000-000000000000',
      WA_PRO_STORE_PUBLISHER_DISPLAY_NAME: 'Example Company',
      WA_PRO_STORE_DISPLAY_NAME: 'WA Pro Desktop',
    }),
    {
      applicationId: 'WAPro',
      displayName: 'WA Pro Desktop',
      identityName: 'ExampleCompany.WAPro',
      publisher: 'CN=00000000-0000-0000-0000-000000000000',
      publisherDisplayName: 'Example Company',
    }
  );
});

test('requires the exact Microsoft Store package identity', () => {
  assert.throws(
    () => validateStoreBuildEnvironment({}),
    /WA_PRO_STORE_IDENTITY_NAME is required/
  );
  assert.throws(
    () =>
      validateStoreBuildEnvironment({
        WA_PRO_STORE_IDENTITY_NAME: 'ExampleCompany.WAPro',
        WA_PRO_STORE_PUBLISHER: 'not-a-distinguished-name',
        WA_PRO_STORE_PUBLISHER_DISPLAY_NAME: 'Example Company',
        WA_PRO_STORE_DISPLAY_NAME: 'WA Pro Desktop',
      }),
    /must be the exact distinguished name/
  );
});
