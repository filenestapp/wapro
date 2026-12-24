// Run with node --test tests/apiUrl.test.mjs.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer, loadConfigFromFile } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const configFile = join(root, 'vite.config.ts');
const started = process.cwd();
delete process.env.VITE_API_URL;

/** Runs in a folder of its own, so that the env files of the developer do not count. */
async function withEnvFile(content, run) {
  const folder = mkdtempSync(join(tmpdir(), 'admin-portal-env-'));
  if (content) writeFileSync(join(folder, '.env.development.local'), content);
  process.chdir(folder);
  try {
    await run(folder);
  } finally {
    process.chdir(started);
    rmSync(folder, { recursive: true });
  }
}

const targets = async () => {
  const { config } = await loadConfigFromFile({ command: 'serve', mode: 'development' }, configFile);
  return Object.values(config.server.proxy).map(({ target }) => target);
};

test('without a setting the development server uses the default port of the server', () =>
  withEnvFile('', async () => assert.deepEqual(await targets(), ['http://localhost:8080', 'http://localhost:8080'])));

test('requests of the development page reach the server of .env.development.local', async () => {
  const reached = [];
  const backend = createHttpServer((request, response) => { reached.push(request.url); response.end('{}'); });
  await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
  try {
    await withEnvFile(`VITE_API_URL=http://127.0.0.1:${backend.address().port}\n`, async folder => {
      const vite = await createServer({ root, configFile, mode: 'development', logLevel: 'silent', cacheDir: join(folder, 'cache'), server: { port: 0, host: '127.0.0.1' }, optimizeDeps: { noDiscovery: true } });
      try {
        await vite.listen();
        const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
        for (const path of ['/admin/me', '/api/auth/send-code']) assert.equal((await fetch(origin + path)).status, 200);
      } finally {
        await vite.close();
      }
    });
    assert.deepEqual(reached, ['/admin/me', '/api/auth/send-code']);
  } finally {
    backend.close();
  }
});

test('an empty runtime value means the same origin, and another value wins over the build', async () => {
  const vite = await createServer({ root, configFile: false, mode: 'production', logLevel: 'silent', server: { middlewareMode: true, ws: false, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  Object.assign(globalThis, { window: { localStorage: storage }, localStorage: storage });
  try {
    const { getApiBaseUrl } = await vite.ssrLoadModule('/src/services/api.ts');
    window.__WAPRO_RUNTIME_CONFIG__ = { VITE_API_URL: '' };
    assert.equal(getApiBaseUrl(), '');
    window.__WAPRO_RUNTIME_CONFIG__ = { VITE_API_URL: 'https://api.example.com' };
    assert.equal(getApiBaseUrl(), 'https://api.example.com');
  } finally {
    delete globalThis.window;
    delete globalThis.localStorage;
    await vite.close();
  }
});
