import { describe, it, expect } from 'vitest';
// @ts-expect-error - plain ESM build script without type declarations
import { applyEndpointHosts } from '../../scripts/apply-endpoint-hosts.mjs';
// @ts-expect-error - plain ESM build script without type declarations
import { resolveAdminPortalUrl, resolveEndpoints, DEFAULT_PRODUCTION_API_URL, DEFAULT_DEVELOPMENT_API_URL } from '../../scripts/endpoint-config.mjs';

const baseManifest = {
  host_permissions: ['https://web.whatsapp.com/*'],
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'self'; connect-src 'self'; frame-src 'self';",
  },
};

describe('applyEndpointHosts', () => {
  it('adds API, websocket and media origins', () => {
    const manifest = applyEndpointHosts(baseManifest, {
      apiUrl: 'https://api.acme.test/api',
      s3Url: 'https://media.acme.test/bucket',
      extraConnectOrigins: ['https://n8n.acme.test/webhook'],
    });

    expect(manifest.host_permissions).toEqual([
      'https://web.whatsapp.com/*',
      'https://api.acme.test/*',
      'https://media.acme.test/*',
      'https://n8n.acme.test/*',
    ]);
    expect(manifest.content_security_policy.extension_pages).toBe(
      "script-src 'self'; object-src 'self'; connect-src 'self' https://api.acme.test wss://api.acme.test https://media.acme.test https://n8n.acme.test; frame-src 'self';",
    );
  });

  it('does not duplicate origins already present', () => {
    const once = applyEndpointHosts(baseManifest, { apiUrl: 'http://localhost:8080/api', s3Url: 'http://localhost:8080' });
    const twice = applyEndpointHosts(once, { apiUrl: 'http://localhost:8080/api', s3Url: 'http://localhost:8080' });

    expect(twice.host_permissions).toEqual(['https://web.whatsapp.com/*', 'http://localhost:8080/*']);
    expect(twice.content_security_policy.extension_pages).toContain("connect-src 'self' http://localhost:8080 ws://localhost:8080;");
  });

  it('rejects invalid URLs', () => {
    expect(() => applyEndpointHosts(baseManifest, { apiUrl: 'not a url', s3Url: 'https://media.acme.test' })).toThrow('Invalid endpoint URL');
  });
});

describe('resolveEndpoints', () => {
  it('falls back to mode defaults', () => {
    expect(resolveEndpoints({}, false).apiUrl).toBe(DEFAULT_PRODUCTION_API_URL);
    expect(resolveEndpoints({}, true).apiUrl).toBe(DEFAULT_DEVELOPMENT_API_URL);
  });

  it('reads configured values', () => {
    const endpoints = resolveEndpoints({
      VITE_WA_PLUS_API_URL: 'https://api.acme.test/api',
      S3_URL: 'https://media.acme.test',
      WA_PLUS_EXTRA_CONNECT_ORIGINS: ' https://a.test , ,https://b.test',
    }, false);

    expect(endpoints).toEqual({
      apiUrl: 'https://api.acme.test/api',
      s3Url: 'https://media.acme.test',
      extraConnectOrigins: ['https://a.test', 'https://b.test'],
    });
  });

  it('opens the local Admin Portal only from development builds', () => {
    expect(resolveAdminPortalUrl({}, false)).toBe('https://admin-portal.wapro.ai');
    expect(resolveAdminPortalUrl({}, true)).toBe('http://localhost:5175');
    expect(resolveAdminPortalUrl({ VITE_WA_PLUS_ADMIN_PORTAL_URL: ' https://portal.acme.test ' }, true)).toBe('https://portal.acme.test');
  });
});
