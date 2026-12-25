import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { paths } from './update-wa-js.mjs';

// Runs in its own process, because without WhatsApp some WA-JS listeners fail and its loader keeps polling.
const probe = `
  const { readFileSync, writeSync } = require('node:fs');
  const requests = [];
  const record = (name) => (...args) => { requests.push(name + ' ' + args[0]); return Promise.resolve({}); };
  const storage = {};
  const browser = {
    require: (id) => (id === '__debug' ? { modulesMap: {} } : undefined),
    __d() {}, setTimeout, clearTimeout, setInterval() {}, clearInterval() {}, URLSearchParams,
    localStorage: storage, sessionStorage: storage, screen: { width: 1, height: 1 },
    location: { href: 'https://web.whatsapp.com/', hostname: 'web.whatsapp.com', protocol: 'https:' },
    document: { title: 'WhatsApp', referrer: '' },
    navigator: { userAgent: '', language: 'en', languages: ['en'], sendBeacon: record('sendBeacon') },
    fetch: record('fetch'),
    XMLHttpRequest: class { open(method, url) { requests.push(method + ' ' + url); } send() {} },
    Image: class { set src(url) { requests.push('image ' + url); } },
  };
  browser.self = browser.window = browser;
  process.on('unhandledRejection', () => {});
  process.on('uncaughtException', () => {});
  require('node:vm').runInNewContext(readFileSync(process.argv[1], 'utf8'), browser);
  const { disableGoogleAnalytics, googleAnalyticsId, linkPreviewApiServers } = browser.WPP.config;
  // WA-JS reports every WhatsApp module that it can not find.
  for (const name of Object.keys(browser.WPP.whatsapp)) {
    try { browser.WPP.whatsapp[name]; } catch {}
  }
  setTimeout(() => {
    writeSync(1, JSON.stringify({
      config: { disableGoogleAnalytics, googleAnalyticsId, linkPreviewApiServers }, requests, storage,
    }));
    process.exit(0);
  }, 3000);
`;

test('the optional external connections of WA-JS are off when the bundle loads', () => {
  const result = spawnSync(process.execPath, ['-e', probe, paths.bundle], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    config: { disableGoogleAnalytics: true, googleAnalyticsId: null, linkPreviewApiServers: [] },
    requests: [],
    storage: {},
  });
});

test('the bundle names no unknown address', () => {
  const bundle = readFileSync(paths.bundle, 'utf8');
  const hosts = new Set([...bundle.matchAll(/(?:https?|wss?):\/\/([a-z0-9.-]+)/gi)].map(([, host]) => host));
  assert.deepEqual([...hosts].sort(), [
    'analytics.google.com', // Off, see above.
    'chat.whatsapp.com',
    'wa.me',
    'whatsapp.com',
    'www.whatsapp.com',
  ]);
});
