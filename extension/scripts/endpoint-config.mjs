// Shared build-time endpoint configuration for the extension.
//
// The API and media hosts are not hardcoded in the manifests. They come from
// env files (.env, .env.local, .env.<mode>, .env.<mode>.local) or the process
// environment, and are written into dist/manifest.json by
// scripts/apply-endpoint-hosts.mjs.
//
//   VITE_WA_PLUS_API_URL            API base URL, e.g. https://api.example.com/api
//   S3_URL                          Public media base URL, e.g. https://media.example.com
//   VITE_WA_PLUS_ADMIN_PORTAL_URL   Admin Portal that "My account" opens
//   WA_PLUS_EXTRA_CONNECT_ORIGINS   Optional, comma separated extra origins the
//                                   panel may connect to (e.g. an n8n instance)
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const DEFAULT_PRODUCTION_API_URL = 'https://api.wapro.ai/api';
export const DEFAULT_DEVELOPMENT_API_URL = 'http://localhost:8080/api';
export const DEFAULT_S3_URL = 'https://media.wapro.ai';

export const DEFAULT_PRODUCTION_ADMIN_PORTAL_URL = 'https://admin-portal.wapro.ai';
export const DEFAULT_DEVELOPMENT_ADMIN_PORTAL_URL = 'http://localhost:5175';

export const parseEnvFile = (filePath) => {
  if (!existsSync(filePath)) return {};

  return readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .reduce((env, line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return env;

      const separatorIndex = trimmed.indexOf('=');
      if (separatorIndex === -1) return env;

      const key = trimmed.slice(0, separatorIndex).trim();
      let value = trimmed.slice(separatorIndex + 1).trim();

      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      env[key] = value;
      return env;
    }, {});
};

export const loadBuildEnv = (mode, baseDirectory) => {
  const files = ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`];

  return files.reduce((env, fileName) => ({
    ...env,
    ...parseEnvFile(resolve(baseDirectory, fileName)),
  }), { ...process.env });
};

export const resolveEndpoints = (env, isDev) => ({
  apiUrl: env.VITE_WA_PLUS_API_URL || (isDev ? DEFAULT_DEVELOPMENT_API_URL : DEFAULT_PRODUCTION_API_URL),
  s3Url: env.S3_URL || DEFAULT_S3_URL,
  extraConnectOrigins: String(env.WA_PLUS_EXTRA_CONNECT_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
});

export const resolveAdminPortalUrl = (env, isDev) => String(env.VITE_WA_PLUS_ADMIN_PORTAL_URL || '').trim()
  || (isDev ? DEFAULT_DEVELOPMENT_ADMIN_PORTAL_URL : DEFAULT_PRODUCTION_ADMIN_PORTAL_URL);
