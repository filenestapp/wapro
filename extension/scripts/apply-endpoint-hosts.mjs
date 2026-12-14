// Writes the configured API and media origins into a built manifest:
// host_permissions gets "<origin>/*" and the extension pages CSP connect-src
// gets the origin (plus the ws/wss variant for the API, used by the WebSocket).
//
// Usage: node scripts/apply-endpoint-hosts.mjs [production|development] [manifestPath]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBuildEnv, resolveEndpoints } from './endpoint-config.mjs';

const toOrigin = (value) => {
  try {
    return new URL(value).origin;
  } catch {
    throw new Error(`Invalid endpoint URL: ${value}`);
  }
};

const toWebSocketOrigin = (origin) => origin.replace(/^http(s?):/, 'ws$1:');

const unique = (values) => [...new Set(values)];

export const applyEndpointHosts = (manifest, { apiUrl, s3Url, extraConnectOrigins = [] }) => {
  const apiOrigin = toOrigin(apiUrl);
  const mediaOrigin = toOrigin(s3Url);
  const extraOrigins = extraConnectOrigins.map(toOrigin);

  const hostOrigins = unique([apiOrigin, mediaOrigin, ...extraOrigins]);
  const connectOrigins = unique([apiOrigin, toWebSocketOrigin(apiOrigin), mediaOrigin, ...extraOrigins]);

  const next = { ...manifest };
  next.host_permissions = unique([
    ...(manifest.host_permissions || []),
    ...hostOrigins.map((origin) => `${origin}/*`),
  ]);

  const csp = manifest.content_security_policy?.extension_pages;
  if (typeof csp === 'string') {
    const directives = csp.split(';').map((part) => part.trim()).filter(Boolean);
    const connectIndex = directives.findIndex((part) => part.startsWith('connect-src'));
    if (connectIndex === -1) {
      directives.push(`connect-src 'self' ${connectOrigins.join(' ')}`);
    } else {
      const sources = directives[connectIndex].split(/\s+/).slice(1);
      directives[connectIndex] = `connect-src ${unique([...sources, ...connectOrigins]).join(' ')}`;
    }
    next.content_security_policy = {
      ...manifest.content_security_policy,
      extension_pages: `${directives.join('; ')};`,
    };
  }

  return next;
};

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const extensionDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const mode = process.argv[2] === 'development' ? 'development' : 'production';
  const manifestPath = resolve(extensionDirectory, process.argv[3] || 'dist/manifest.json');

  const endpoints = resolveEndpoints(loadBuildEnv(mode, extensionDirectory), mode === 'development');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  writeFileSync(manifestPath, `${JSON.stringify(applyEndpointHosts(manifest, endpoints), null, 2)}\n`, 'utf8');

  console.info(`Applied endpoint hosts (${mode}) to ${manifestPath}: api=${endpoints.apiUrl} media=${endpoints.s3Url}`);
}
