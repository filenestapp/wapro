// Run with node --test tests/locales.test.mjs.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { extensionPermissionModules } from '../src/config/extensionPermissionCatalog.ts';

const root = new URL('../src/', import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(`i18n/locales/${name}.json`, root), 'utf8'));
const en = read('en');
const zh = read('zh');

test('English and Chinese have the same messages', () => {
  assert.deepEqual(Object.keys(en).filter(key => !(key in zh)), []);
  assert.deepEqual(Object.keys(zh).filter(key => !(key in en)), []);
});

test('a message uses the same values in both languages', () => {
  const values = (text) => [...new Set([...text.matchAll(/\{(\w+)/g)].map(match => match[1]))].sort();
  for (const key of Object.keys(en)) assert.deepEqual(values(zh[key]), values(en[key]), key);
});

test('every fixed text of useT has a message', () => {
  const files = readdirSync(root, { recursive: true }).filter(name => /\.tsx?$/.test(name));
  const missing = files.flatMap(name => {
    const source = readFileSync(new URL(name, root), 'utf8');
    if (!source.includes('= useT();')) return [];
    return [...source.matchAll(/\bt\('([^']+)'/g)].map(match => match[1]).filter(key => !(key in en)).map(key => `${name}: ${key}`);
  });
  assert.deepEqual(missing, []);
});

test('every permission of the extension roles has a message', () => {
  const missing = extensionPermissionModules.flatMap(module => [
    `extension.module.${module.key}`,
    ...module.pages.map(page => `extension.pages.${page.key}`),
    ...module.operations.map(operation => `extension.operations.${operation.key}`),
  ]).filter(key => !(key in en));
  assert.deepEqual(missing, []);
});

test('every permission of the portal routes has a readable name', () => {
  const routes = readFileSync(new URL('../../server/internal/api/routes_admin.go', root), 'utf8');
  const names = [...routes.matchAll(/AdminPermissionRequired\([^,]+, "([a-z_]+):([a-z_]+)"\)/g)];
  assert.ok(names.length > 0);
  const missing = names.flatMap(([, resource, action]) => [`permission.module.${resource}`, `permission.action.${action}`])
    .filter(key => !(key in en));
  assert.deepEqual([...new Set(missing)], []);
});
