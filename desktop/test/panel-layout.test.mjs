import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const { toPanelViewBounds, synchronizeZoomFactor } = require('../src/panel-layout.cjs');
const content = { width: 1440, height: 900 };

for (const [factor, raw, expected] of [
  [0.5, { x: 1930, y: 0, width: 950, height: 1800 }, { x: 965, y: 0, width: 475, height: 900 }],
  [0.8, { x: 850, y: 0, width: 950, height: 1125 }, { x: 680, y: 0, width: 760, height: 900 }],
  [1, { x: 490, y: 0, width: 950, height: 900 }, { x: 490, y: 0, width: 950, height: 900 }],
  [1.25, { x: 202, y: 0, width: 950, height: 720 }, { x: 253, y: 0, width: 1187, height: 900 }],
]) {
  test(`converts CSS panel bounds to DIP at ${factor * 100}% zoom`, () => {
    assert.deepEqual(toPanelViewBounds(raw, content, factor), expected);
  });
}

test('clips scaled bounds to the window without applying screen DPI twice', () => {
  assert.deepEqual(toPanelViewBounds(
    { x: -100, y: -50, width: 2000, height: 1500 }, content, 1
  ), { x: 0, y: 0, width: 1440, height: 900 });
  assert.deepEqual(toPanelViewBounds(
    { x: 4000, y: 2000, width: 950, height: 900 }, content, 1
  ), { x: 1439, y: 899, width: 1, height: 1 });
});

test('rejects invalid geometry and zoom factors', () => {
  const raw = { x: 0, y: 0, width: 950, height: 900 };
  for (const factor of [0, -1, NaN, Infinity]) {
    assert.equal(toPanelViewBounds(raw, content, factor), null);
  }
  for (const invalid of [null, { ...raw, x: NaN }, { ...raw, width: -10 }]) {
    assert.equal(toPanelViewBounds(invalid, content, 1), null);
  }
  assert.equal(toPanelViewBounds(raw, { width: 0, height: 900 }, 1), null);
});

function contents(initialFactor = 1) {
  return {
    factor: initialFactor,
    updates: [],
    destroyed: false,
    isDestroyed() { return this.destroyed; },
    getZoomFactor() { return this.factor; },
    setZoomFactor(value) { this.factor = value; this.updates.push(value); },
  };
}

test('synchronizes host and panel zoom in both focus directions without feedback loops', () => {
  const host = contents(0.8), panel = contents();
  synchronizeZoomFactor(host, [host, panel]);
  assert.equal(panel.factor, 0.8);
  assert.deepEqual(host.updates, []);
  synchronizeZoomFactor(panel, [host, panel]);
  assert.deepEqual(panel.updates, [0.8]);

  panel.factor = 1.2;
  synchronizeZoomFactor(panel, [host, panel]);
  assert.equal(host.factor, 1.2);
  host.factor = 1;
  synchronizeZoomFactor(host, [host, panel]);
  assert.equal(panel.factor, 1);
});

test('reapplies host zoom after a panel reload and ignores destroyed contents', () => {
  const host = contents(0.64), reloadedPanel = contents(1);
  synchronizeZoomFactor(host, [reloadedPanel]);
  assert.equal(reloadedPanel.factor, 0.64);
  reloadedPanel.destroyed = true;
  host.factor = 1;
  synchronizeZoomFactor(host, [reloadedPanel, null]);
  assert.equal(reloadedPanel.factor, 0.64);
  host.destroyed = true;
  assert.doesNotThrow(() => synchronizeZoomFactor(host, [reloadedPanel]));
});

for (const name of ['preload.cjs', 'panel-preload.cjs']) {
  test(`${name} reports viewport changes without accepting renderer zoom values`, () => {
    const listeners = new Map(), sent = [];
    runInNewContext(readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8'), {
      require: () => ({ ipcRenderer: { send: (...args) => sent.push(args), on() {} } }),
      window: { addEventListener: (event, callback) => listeners.set(event, callback) },
      document: { documentElement: { dataset: {} } },
    });
    assert.deepEqual(sent, []);
    listeners.get('resize')();
    assert.deepEqual(sent, [['wa-pro:zoom-changed']]);
  });
}

test('zoom IPC accepts only the host and a ready, trusted panel', () => {
  const source = readFileSync(new URL('../src/main.cjs', import.meta.url), 'utf8');
  const bridge = source.slice(
    source.indexOf('function installNativeBridge()'),
    source.indexOf('function finishSmokeTest(')
  );
  const host = { ...contents(), url: 'https://web.whatsapp.com/', getURL() { return this.url; } };
  const panel = { ...contents(), url: 'chrome-extension://test/panel/index.html', getURL() { return this.url; } };
  const handlers = new Map(), synchronized = [];
  const context = {
    ipcMain: { on: (channel, handler) => handlers.set(channel, handler), handle() {} },
    mainWindow: { isDestroyed: () => false, webContents: host },
    panelView: { webContents: panel },
    panelViewReady: true,
    desktopExtension: { url: 'chrome-extension://test/' },
    isAllowedWhatsAppUrl: url => new URL(url).origin === 'https://web.whatsapp.com',
    synchronizeDesktopZoom: sender => synchronized.push(sender),
    ZOOM_CHANGED_CHANNEL: 'zoom',
    SCREENSHOT_CHANNEL: 'screenshot',
    PANEL_MESSAGE_CHANNEL: 'host-to-panel',
    PANEL_TO_HOST_CHANNEL: 'panel-to-host',
    PANEL_VIEW_STATE_CHANNEL: 'panel-state',
  };
  runInNewContext(`${bridge}\ninstallNativeBridge();`, context);
  const receive = sender => handlers.get('zoom')({ sender });

  receive({ ...contents(), getURL: () => 'https://web.whatsapp.com/' });
  host.url = 'https://example.com/';
  receive(host);
  host.url = 'https://web.whatsapp.com/';
  panel.url = 'chrome-extension://other/panel/index.html';
  receive(panel);
  panel.url = 'chrome-extension://test/panel/index.html';
  context.panelViewReady = false;
  receive(panel);
  assert.deepEqual(synchronized, []);

  context.panelViewReady = true;
  receive(host);
  receive(panel);
  assert.deepEqual(synchronized, [host, panel]);
  host.destroyed = true;
  assert.doesNotThrow(() => receive(host));
  assert.equal(synchronized.length, 2);
});
