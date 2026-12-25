import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(testDirectory, '..');

test('remote WhatsApp content uses isolated and sandboxed preferences', async () => {
  const mainSource = await readFile(
    path.join(desktopDirectory, 'src/main.cjs'),
    'utf8'
  );

  assert.match(mainSource, /nodeIntegration:\s*false/);
  assert.match(mainSource, /contextIsolation:\s*true/);
  assert.match(mainSource, /sandbox:\s*true/);
  assert.match(mainSource, /webSecurity:\s*true/);
  assert.match(mainSource, /allowRunningInsecureContent:\s*false/);
  assert.match(mainSource, /setUserAgent\(CHROME_USER_AGENT\)/);
  assert.match(mainSource, /function shouldAllowDevTools\(/);
  assert.match(mainSource, /devTools:\s*shouldAllowDevTools\(\)/);
  assert.match(mainSource, /Toggle Developer Tools/);
  assert.match(mainSource, /Log WA Pro Panel Diagnostics/);
  assert.match(mainSource, /Toggle WA Pro Panel Developer Tools/);
  assert.match(
    mainSource,
    /autoHideMenuBar:\s*process\.platform === 'darwin'/
  );
  assert.doesNotMatch(mainSource, /titleBarStyle:\s*'hidden'/);
  assert.doesNotMatch(mainSource, /titleBarOverlay:/);
  assert.doesNotMatch(mainSource, /WINDOWS_TITLE_BAR_HEIGHT/);
  assert.doesNotMatch(mainSource, /TITLE_BAR_MENU_CHANNEL/);
  assert.match(mainSource, /window\.setMenuBarVisibility\(true\)/);
  const preloadSource = await readFile(
    path.join(desktopDirectory, 'src/preload.cjs'),
    'utf8'
  );
  assert.doesNotMatch(preloadSource, /wa-pro-windows-title-bar/);
  assert.doesNotMatch(preloadSource, /TITLE_BAR_CONFIG_CHANNEL/);
  assert.doesNotMatch(preloadSource, /TITLE_BAR_MENU_CHANNEL/);
  assert.doesNotMatch(mainSource, /role:\s*'togglefullscreen'/);
  assert.match(mainSource, /label:\s*'Help'/);
  assert.match(mainSource, /label:\s*'Check for Updates…'/);
  assert.match(mainSource, /--devtools/);
  assert.match(mainSource, /--diagnose-panel/);
  assert.match(mainSource, /--wa-pro-debug=1/);
  assert.match(mainSource, /searchParams\.set\('debug', '1'\)/);
  assert.match(mainSource, /Enable WA Pro Debug Logging/);
  assert.match(mainSource, /loadDesktopSettings/);
  assert.match(mainSource, /saveDesktopSettings/);
  assert.match(mainSource, /createPanelUrl\(incomingUserId\)/);
  assert.match(mainSource, /persist:wa-pro-development/);
  assert.match(mainSource, /framesInSubtree/);
  assert.match(mainSource, /new WebContentsView/);
  assert.match(mainSource, /panel-preload\.cjs/);
  assert.match(mainSource, /event\.sender !== panelView\.webContents/);
  assert.match(mainSource, /installEditContextMenu\(window\.webContents\)/);
  assert.match(mainSource, /installEditContextMenu\(view\.webContents\)/);
  assert.match(mainSource, /targetWebContents\.copy\(\)/);
  assert.match(mainSource, /targetWebContents\.paste\(\)/);
});

test('automatic updates are production-only and use the bundled extension version', async () => {
  const updaterSource = await readFile(
    path.join(desktopDirectory, 'src/update-manager.cjs'),
    'utf8'
  );
  const packageSource = JSON.parse(
    await readFile(path.join(desktopDirectory, 'package.json'), 'utf8')
  );

  assert.equal(typeof packageSource.dependencies['electron-updater'], 'string');
  assert.match(updaterSource, /app\.isPackaged/);
  assert.match(updaterSource, /updateChannel === 'production'/);
  assert.match(updaterSource, /autoUpdater\.autoDownload = true/);
  assert.match(updaterSource, /autoUpdater\.quitAndInstall/);
  assert.match(updaterSource, /bundled extension/i);
  assert.match(updaterSource, /UPDATE_REMINDER_INTERVAL_MS/);
  assert.match(updaterSource, /WA Pro Update Available/);
  assert.match(updaterSource, /WA Pro Update Ready/);
  assert.match(updaterSource, /Later/);
  assert.match(updaterSource, /scheduleRestartReminder/);
  assert.match(updaterSource, /microsoft-store/);
  assert.match(updaterSource, /Updates for this build are installed by Microsoft Store/);
});

test('native screenshot bridge is restricted to WhatsApp Web', async () => {
  const mainSource = await readFile(
    path.join(desktopDirectory, 'src/main.cjs'),
    'utf8'
  );
  const preloadSource = await readFile(
    path.join(desktopDirectory, 'src/preload.cjs'),
    'utf8'
  );

  assert.match(mainSource, /isAllowedWhatsAppUrl\(event\.sender\.getURL\(\)\)/);
  assert.match(preloadSource, /event\.origin !== WHATSAPP_ORIGIN/);
  assert.match(preloadSource, /activeRequests\.size >= 1/);
  assert.match(preloadSource, /PANEL_VIEW_STATE_CHANNEL/);
  assert.match(preloadSource, /PANEL_TO_HOST_DELIVERY_CHANNEL/);
  assert.doesNotMatch(preloadSource, /wa-pro-windows-title-bar/);
  assert.doesNotMatch(preloadSource, /TITLE_BAR_CONFIG_CHANNEL/);
  assert.doesNotMatch(preloadSource, /TITLE_BAR_MENU_CHANNEL/);
});

test('external Stripe and portal URLs require valid https scheme before shell.openExternal', async () => {
  const mainSource = await readFile(
    path.join(desktopDirectory, 'src/main.cjs'),
    'utf8'
  );

  assert.match(mainSource, /function isAllowedExternalUrl\(/);
  assert.match(mainSource, /parsed\.protocol === 'https:'/);
  assert.match(mainSource, /if \(isAllowedExternalUrl\(url\)\) \{\s*void shell\.openExternal\(url\);/);
  assert.match(mainSource, /if \(isAllowedExternalUrl\(navigationUrl\)\) \{\s*void shell\.openExternal\(navigationUrl\);/);
});

test('only development builds open http pages of this computer', async () => {
  const mainSource = await readFile(path.join(desktopDirectory, 'src/main.cjs'), 'utf8');
  const source = mainSource.match(/function isAllowedExternalUrl\(rawUrl\) \{[\s\S]*?\n\}/)[0];
  const allows = (channel) => new Function('getBuildChannel', `${source}; return isAllowedExternalUrl;`)(() => channel);

  for (const channel of ['development', 'production']) {
    assert.equal(allows(channel)('https://admin-portal.wapro.ai/billing'), true);
    for (const url of ['http://example.com/', 'http://localhost.example.com/', 'file:///etc/hosts', 'nonsense']) {
      assert.equal(allows(channel)(url), false, `${channel} ${url}`);
    }
  }
  assert.equal(allows('development')('http://localhost:5175/seats'), true);
  assert.equal(allows('production')('http://localhost:5175/seats'), false);
});
