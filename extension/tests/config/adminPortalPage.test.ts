import { afterEach, expect, it, vi } from 'vitest';
import { adminPortalPage } from '../../src/config/apiConfig';

afterEach(() => vi.unstubAllGlobals());

it('builds the address of an Admin Portal page and refuses unsafe settings', () => {
  const page = (setting?: string) => {
    vi.stubGlobal('__WA_PLUS_ADMIN_PORTAL_URL', setting);
    return adminPortalPage('billing');
  };
  expect(page()).toBe('https://admin-portal.wapro.ai/billing');
  expect(page('https://portal.acme.test')).toBe('https://portal.acme.test/billing');
  expect(page('https://portal.acme.test/app/')).toBe('https://portal.acme.test/app/billing');
  expect(page('http://localhost:5175')).toBe('http://localhost:5175/billing');
  for (const unsafe of ['http://portal.acme.test', 'javascript:alert(1)', 'portal.acme.test']) {
    expect(page(unsafe)).toBe('https://admin-portal.wapro.ai/billing');
  }
});
