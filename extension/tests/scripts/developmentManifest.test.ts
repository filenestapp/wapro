import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
// @ts-expect-error - plain ESM build script without type declarations
import { createDevelopmentManifest } from '../../scripts/development-manifest.mjs';

const read = (name: string) => JSON.parse(readFileSync(resolve(__dirname, '../..', name), 'utf8'));
const endpoints = { apiUrl: 'http://localhost:8088/api', s3Url: 'http://localhost:9000' };

// Chrome writes the first 128 bits of the key's SHA-256 with the letters a to p.
const extensionId = (key: string) =>
  createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)
    .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));

describe('createDevelopmentManifest', () => {
  it('has the extension ID that is registered for Google sign-in', () => {
    const manifest = createDevelopmentManifest(read('manifest.json'), read('manifest.desktop.json'), endpoints);

    expect(extensionId(manifest.key)).toBe('kkmdjkinoknbfmmhelchpcomonkdfalh');
    expect(manifest.permissions).toContain('identity');
  });

  it('can reach the configured server', () => {
    const manifest = createDevelopmentManifest(read('manifest.json'), read('manifest.desktop.json'), endpoints);

    expect(manifest.host_permissions).toContain('http://localhost:8088/*');
    expect(manifest.content_security_policy.extension_pages).toContain(' http://localhost:8088 ws://localhost:8088 ');
  });

  it('fails without a key', () => {
    expect(() => createDevelopmentManifest(read('manifest.json'), {}, endpoints)).toThrow('has no key');
  });

  it('leaves the source manifests of Chrome without a key', () => {
    expect(read('manifest.json').key).toBeUndefined();
    expect(read('manifest.json.prod').key).toBeUndefined();
  });
});
