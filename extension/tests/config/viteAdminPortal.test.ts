import { afterEach, expect, it, vi } from 'vitest';

// Vite itself does not load in jsdom.
vi.mock('vite', () => ({ defineConfig: (config: unknown) => config, loadEnv: () => process.env }));
vi.mock('@vitejs/plugin-react', () => ({ default: () => null }));
import viteConfig from '../../vite.config.js';

afterEach(() => vi.unstubAllEnvs());

it('builds the panel with the Admin Portal of its mode', () => {
  vi.stubEnv('VITE_WA_PLUS_ADMIN_PORTAL_URL', '');
  const address = (mode: string) => (viteConfig as any)({ mode, command: 'build' }).define['globalThis.__WA_PLUS_ADMIN_PORTAL_URL'];
  expect(address('production')).toBe('"https://admin-portal.wapro.ai"');
  expect(address('development')).toBe('"http://localhost:5175"');
  vi.stubEnv('VITE_WA_PLUS_ADMIN_PORTAL_URL', 'https://portal.acme.test');
  expect(address('production')).toBe('"https://portal.acme.test"');
});
