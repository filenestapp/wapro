'use strict';

const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  session,
  shell,
  WebContentsView,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { createChromeUserAgent } = require('./browser-identity.cjs');
const { toPanelViewBounds, synchronizeZoomFactor } = require('./panel-layout.cjs');
const {
  authorizeWithLoopback,
  cancelActiveFlow,
  getDesktopGoogleStatus,
  resolveDesktopClientId,
} = require('./google-oauth.cjs');
const {
  loadDesktopSettings,
  saveDesktopSettings,
} = require('./settings.cjs');
const {
  checkForUpdates,
  disposeAutoUpdates,
  getVersionDetails,
  initializeAutoUpdates,
} = require('./update-manager.cjs');

const WHATSAPP_ORIGIN = 'https://web.whatsapp.com';
const DEFAULT_START_URL = `${WHATSAPP_ORIGIN}/`;
const SCREENSHOT_CHANNEL = 'wa-pro:capture-page';
const PANEL_MESSAGE_CHANNEL = 'wa-pro:host-to-panel';
const PANEL_TO_HOST_CHANNEL = 'wa-pro:panel-to-host';
const PANEL_TO_HOST_DELIVERY_CHANNEL = 'wa-pro:panel-to-host-delivery';
const PANEL_VIEW_STATE_CHANNEL = 'wa-pro:panel-view-state';
const ZOOM_CHANGED_CHANNEL = 'wa-pro:zoom-changed';
const GOOGLE_OAUTH_CHANNEL = 'wa-pro:google-oauth';
const GOOGLE_OAUTH_CANCEL_CHANNEL = 'wa-pro:google-oauth-cancel';
const GOOGLE_OAUTH_STATUS_CHANNEL = 'wa-pro:google-oauth-status';
const SMOKE_TEST_TIMEOUT_MS = 45_000;
const CHROME_USER_AGENT = createChromeUserAgent(
  process.versions.chrome,
  process.platform
);

let mainWindow = null;
let desktopSession = null;
let desktopExtension = null;
let panelView = null;
let panelViewReady = false;
let lastPanelBounds = null;
let panelUserId = null;
let pendingPanelMessages = [];
let smokeTestTimer = null;
let smokeTestFinished = false;
let bundledExtensionVersion = 'unknown';
let desktopSettings = { debugEnabled: false };

function getBuildChannel() {
  const channelArgument = process.argv.find((argument) => {
    return argument.startsWith('--channel=');
  });
  const argumentValue = channelArgument?.split('=', 2)[1];
  if (['development', 'production'].includes(argumentValue)) {
    return argumentValue;
  }

  try {
    const packageMetadata = require('../package.json');
    if (['development', 'production'].includes(packageMetadata.waProChannel)) {
      return packageMetadata.waProChannel;
    }
  } catch {
    // Fall back to an environment-appropriate channel.
  }

  return app.isPackaged ? 'production' : 'development';
}

function getBuildDistribution() {
  const distributionArgument = process.argv.find((argument) => {
    return argument.startsWith('--distribution=');
  });
  const argumentValue = distributionArgument?.split('=', 2)[1];
  if (['direct', 'microsoft-store'].includes(argumentValue)) {
    return argumentValue;
  }

  try {
    const packageMetadata = require('../package.json');
    if (
      ['direct', 'microsoft-store'].includes(
        packageMetadata.waProDistribution
      )
    ) {
      return packageMetadata.waProDistribution;
    }
  } catch {
    // Fall back to direct distribution.
  }

  return 'direct';
}

function getAppId() {
  return getBuildChannel() === 'development'
    ? 'ai.wapro.desktop.dev'
    : 'ai.wapro.desktop';
}

function getDesktopPartition() {
  return getBuildChannel() === 'development'
    ? 'persist:wa-pro-development'
    : 'persist:wa-pro';
}

function configureApplicationIdentity() {
  const applicationName = getBuildChannel() === 'development'
    ? 'WA Pro Dev'
    : 'WA Pro';
  app.setName(applicationName);
  app.setPath(
    'userData',
    path.join(app.getPath('appData'), applicationName)
  );
}

function isSmokeTest() {
  return process.argv.includes('--smoke-test');
}

function isInstallationSmokeTest() {
  return process.argv.includes('--installation-smoke-test');
}

function shouldAutoOpenDevTools() {
  return (
    process.argv.includes('--devtools') ||
    process.env.WA_PRO_ENABLE_DEVTOOLS === '1'
  );
}

function hasDebugOverride() {
  if (
    process.argv.includes('--wa-pro-debug') ||
    process.argv.includes('--wa-pro-debug=1') ||
    process.env.WA_PRO_DEBUG === '1'
  ) {
    return true;
  }

  try {
    return (
      new URL(process.env.WA_PRO_DESKTOP_URL || '').searchParams.get('debug') ===
      '1'
    );
  } catch {
    return false;
  }
}

function shouldEnableDebug() {
  return desktopSettings.debugEnabled || hasDebugOverride();
}

function shouldAllowDevTools() {
  return (
    getBuildChannel() === 'development' ||
    shouldAutoOpenDevTools() ||
    shouldEnableDebug()
  );
}

function setDebugEnabled(enabled) {
  desktopSettings = saveDesktopSettings(app.getPath('userData'), {
    ...desktopSettings,
    debugEnabled: enabled,
  });

  if (panelView && !panelView.webContents.isDestroyed() && panelUserId) {
    panelViewReady = false;
    void panelView.webContents.loadURL(createPanelUrl(panelUserId));
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    void mainWindow.loadURL(getStartUrl(), {
      extraHeaders: 'cache-control: no-cache\npragma: no-cache',
    });
  }
}

function shouldDiagnosePanel() {
  return (
    process.argv.includes('--diagnose-panel') ||
    process.env.WA_PRO_DIAGNOSE_PANEL === '1'
  );
}

function isAllowedWhatsAppUrl(rawUrl) {
  try {
    return new URL(rawUrl).origin === WHATSAPP_ORIGIN;
  } catch {
    return false;
  }
}

function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') return true;
    // Development builds link to the Admin Portal on this computer.
    return getBuildChannel() === 'development' && parsed.protocol === 'http:' && parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

function getStartUrl() {
  const configuredUrl = process.env.WA_PRO_DESKTOP_URL;
  const startUrl = configuredUrl || DEFAULT_START_URL;
  if (!isAllowedWhatsAppUrl(startUrl)) {
    console.warn('Ignoring WA_PRO_DESKTOP_URL because it is not a WhatsApp Web URL.');
    return DEFAULT_START_URL;
  }

  const parsedUrl = new URL(startUrl);
  if (shouldEnableDebug()) {
    parsedUrl.searchParams.set('debug', '1');
  }
  return parsedUrl.href;
}

function getExtensionPath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'extension');
  }

  return path.resolve(__dirname, '../../extension/dist');
}

function validateExtensionDirectory(extensionPath) {
  const requiredFiles = [
    'manifest.json',
    'content/content.js',
    'content/content.css',
    'content/wa-inject.js',
    'content/wapro.js',
    'panel/index.html',
    'panel/app.js',
  ];

  const missingFiles = requiredFiles.filter((relativePath) => {
    return !fs.existsSync(path.join(extensionPath, relativePath));
  });

  if (missingFiles.length > 0) {
    throw new Error(
      `Desktop extension build is incomplete. Missing: ${missingFiles.join(', ')}`
    );
  }
}

function readBundledExtensionVersion(extensionPath) {
  try {
    const versionMetadata = JSON.parse(
      fs.readFileSync(path.join(extensionPath, 'version.json'), 'utf8')
    );
    return typeof versionMetadata.version === 'string'
      ? versionMetadata.version
      : 'unknown';
  } catch (error) {
    console.warn('Unable to read the bundled extension version:', error);
    return 'unknown';
  }
}

function createPanelUrl(userId) {
  const panelUrl = new URL('panel/index.html', desktopExtension.url);
  panelUrl.searchParams.set('desktop', 'true');
  panelUrl.searchParams.set('userId', userId);
  if (shouldEnableDebug()) {
    panelUrl.searchParams.set('debug', '1');
  }
  return panelUrl.href;
}

function configureSession(targetSession) {
  const allowedPermissions = new Set([
    'clipboard-sanitized-write',
    'fullscreen',
    'media',
    'notifications',
  ]);

  const canGrantPermission = (permission, requestingOrigin) => {
    return (
      allowedPermissions.has(permission) &&
      isAllowedWhatsAppUrl(requestingOrigin)
    );
  };

  targetSession.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin) => {
      return canGrantPermission(permission, requestingOrigin);
    }
  );

  targetSession.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      callback(canGrantPermission(permission, details.requestingUrl));
    }
  );

  targetSession.setUserAgent(CHROME_USER_AGENT);
}

async function loadDesktopExtension(targetSession) {
  const extensionPath = getExtensionPath();
  validateExtensionDirectory(extensionPath);

  const loadedExtension = await targetSession.extensions.loadExtension(
    extensionPath,
    { allowFileAccess: false }
  );

  console.info(
    `Loaded WA Pro desktop extension ${loadedExtension.id} from ${extensionPath}`
  );

  return loadedExtension;
}

function installNavigationGuards(window) {
  window.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isAllowedWhatsAppUrl(navigationUrl)) {
      event.preventDefault();

      if (isAllowedExternalUrl(navigationUrl)) {
        void shell.openExternal(navigationUrl);
      }
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }

    return { action: 'deny' };
  });
}

function installDiagnostics(window) {
  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
      if (!isMainFrame) {
        return;
      }

      console.error(
        `Failed to load ${validatedUrl}: ${errorCode} ${errorDescription}`
      );
    }
  );

  window.webContents.on('render-process-gone', (_event, details) => {
    console.error(`WhatsApp renderer exited: ${details.reason}`);
  });

  window.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error(`Preload failed at ${preloadPath}:`, error);
  });

  window.webContents.on('console-message', (event) => {
    if (
      event.level !== 'error' &&
      event.level !== 'warning' &&
      !event.message.includes('WA Pro') &&
      !event.message.includes('CrashLogger') &&
      !event.message.includes('ErrorBoundary')
    ) {
      return;
    }

    const frameUrl = event.frame?.url || event.sourceId || 'unknown frame';
    console.info(
      `[Renderer ${event.level}] ${frameUrl}:${event.lineNumber} ${event.message}`
    );
  });
}

function toggleDevTools(window) {
  if (!window || window.isDestroyed()) {
    return;
  }

  if (window.webContents.isDevToolsOpened()) {
    window.webContents.closeDevTools();
  } else {
    window.webContents.openDevTools({ mode: 'detach' });
  }
}

function togglePanelDevTools() {
  if (!panelView || panelView.webContents.isDestroyed()) {
    return;
  }

  if (panelView.webContents.isDevToolsOpened()) {
    panelView.webContents.closeDevTools();
  } else {
    panelView.webContents.openDevTools({ mode: 'detach' });
  }
}

function findPanelFrame(window) {
  if (!window || window.isDestroyed()) {
    return null;
  }

  return (
    window.webContents.mainFrame.framesInSubtree.find((frame) => {
      return frame.url.includes('/panel/index.html');
    }) || null
  );
}

async function collectPanelDiagnostics(window, reason = 'manual') {
  const panelFrame = findPanelFrame(window);
  const panelWebContents =
    panelView && !panelView.webContents.isDestroyed()
      ? panelView.webContents
      : null;
  const diagnosticTarget = panelWebContents || panelFrame;
  if (!diagnosticTarget) {
    const result = {
      reason,
      found: false,
      frameUrls: window && !window.isDestroyed()
        ? window.webContents.mainFrame.framesInSubtree.map((frame) => frame.url)
        : [],
    };
    console.warn(`WA_PRO_PANEL_DIAGNOSTIC ${JSON.stringify(result)}`);
    return result;
  }

  try {
    const result = await diagnosticTarget.executeJavaScript(`
      (() => {
        const root = document.getElementById('root');
        const rootRect = root?.getBoundingClientRect();
        const bodyRect = document.body?.getBoundingClientRect();
        const rootStyle = root ? getComputedStyle(root) : null;
        const bodyStyle = document.body ? getComputedStyle(document.body) : null;
        const htmlStyle = getComputedStyle(document.documentElement);

        return {
          found: true,
          url: location.href,
          title: document.title,
          readyState: document.readyState,
          viewport: {
            width: innerWidth,
            height: innerHeight,
            devicePixelRatio
          },
          scriptCount: document.scripts.length,
          stylesheetCount: document.styleSheets.length,
          rootChildCount: root?.childElementCount || 0,
          bodyText: document.body?.innerText.slice(0, 1500) || '',
          rootHtml: root?.innerHTML.slice(0, 1500) || '',
          rootRect: rootRect ? {
            x: rootRect.x,
            y: rootRect.y,
            width: rootRect.width,
            height: rootRect.height
          } : null,
          bodyRect: bodyRect ? {
            x: bodyRect.x,
            y: bodyRect.y,
            width: bodyRect.width,
            height: bodyRect.height
          } : null,
          styles: {
            htmlDisplay: htmlStyle.display,
            htmlVisibility: htmlStyle.visibility,
            htmlOpacity: htmlStyle.opacity,
            bodyDisplay: bodyStyle?.display,
            bodyVisibility: bodyStyle?.visibility,
            bodyOpacity: bodyStyle?.opacity,
            bodyBackground: bodyStyle?.backgroundColor,
            rootDisplay: rootStyle?.display,
            rootVisibility: rootStyle?.visibility,
            rootOpacity: rootStyle?.opacity
          }
        };
      })()
    `);
    const details = { reason, ...result };
    console.info(`WA_PRO_PANEL_DIAGNOSTIC ${JSON.stringify(details)}`);
    return details;
  } catch (error) {
    const result = {
      reason,
      found: true,
      url: panelWebContents?.getURL() || panelFrame?.url,
      error: error instanceof Error ? error.message : String(error),
    };
    console.error(`WA_PRO_PANEL_DIAGNOSTIC ${JSON.stringify(result)}`);
    return result;
  }
}

function schedulePanelDiagnostics(window, reason) {
  for (const delay of [250, 2_000, 8_000]) {
    setTimeout(() => {
      if (!window.isDestroyed()) {
        void collectPanelDiagnostics(window, `${reason}-${delay}ms`);
      }
    }, delay);
  }
}

function installPanelDiagnostics(window) {
  window.webContents.on('did-frame-finish-load', () => {
    if (shouldDiagnosePanel() && findPanelFrame(window)) {
      schedulePanelDiagnostics(window, 'panel-frame-loaded');
    }
  });

  if (!shouldDiagnosePanel()) {
    return;
  }

  window.webContents.once('did-finish-load', () => {
    void window.webContents.executeJavaScript(`
      new Promise((resolve) => {
        const deadline = Date.now() + 30000;
        const openPanel = () => {
          const dashboardButton =
            document.querySelector('.wa-plus-menu-item[data-page="dashboard"]');
          if (dashboardButton) {
            dashboardButton.click();
            resolve(true);
            return;
          }

          if (Date.now() >= deadline) {
            resolve(false);
            return;
          }

          setTimeout(openPanel, 250);
        };
        openPanel();
      })
    `).then((opened) => {
      console.info(`WA Pro panel diagnostic drawer opened: ${opened}`);
      schedulePanelDiagnostics(window, 'drawer-opened');
    }).catch((error) => {
      console.error('Failed to open the WA Pro panel for diagnostics:', error);
    });
  });
}

function installDevToolsControls(window) {
  window.webContents.on('before-input-event', (event, input) => {
    const isMacShortcut =
      process.platform === 'darwin' &&
      input.meta &&
      input.alt &&
      input.key.toLowerCase() === 'i';
    const isOtherPlatformShortcut =
      process.platform !== 'darwin' &&
      input.control &&
      input.shift &&
      input.key.toLowerCase() === 'i';

    if (!isMacShortcut && !isOtherPlatformShortcut) {
      return;
    }

    event.preventDefault();
    toggleDevTools(window);
  });

  if (shouldAutoOpenDevTools()) {
    window.webContents.once('did-finish-load', () => {
      window.webContents.openDevTools({ mode: 'detach' });
    });
  }
}

async function showVersionDetails() {
  const details = getVersionDetails();
  const messageOptions = {
    type: 'info',
    title: 'WA Pro Version',
    message: `WA Pro ${details.appVersion}`,
    detail:
      `Bundled extension: ${details.extensionVersion}\n` +
      `Channel: ${details.channel}\n` +
      `Distribution: ${details.distribution}\n` +
      `Automatic updates: ${details.automaticUpdatesEnabled ? 'enabled' : 'disabled'}`,
  };

  if (mainWindow && !mainWindow.isDestroyed()) {
    await dialog.showMessageBox(mainWindow, messageOptions);
  } else {
    await dialog.showMessageBox(messageOptions);
  }
}

function createVersionMenuItems() {
  return [
    {
      label: 'About WA Pro Version',
      click: () => {
        void showVersionDetails();
      },
    },
    {
      label: 'Check for Updates…',
      click: () => {
        void checkForUpdates({ manual: true });
      },
    },
  ];
}

function installApplicationMenu() {
  const template = [];

  if (process.platform === 'darwin') {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' },
        ...createVersionMenuItems(),
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    });
  } else {
    template.push({
      id: 'file-menu',
      label: 'File',
      submenu: [{ role: 'quit', label: 'Exit' }],
    });
  }

  template.push(
    {
      id: 'edit-menu',
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      id: 'view-menu',
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        ...(shouldAllowDevTools()
          ? [
              { type: 'separator' },
              {
                label: 'Toggle Developer Tools',
                accelerator:
                  process.platform === 'darwin'
                    ? 'Alt+Command+I'
                    : 'Ctrl+Shift+I',
                click: () => toggleDevTools(BrowserWindow.getFocusedWindow()),
              },
              {
                label: 'Log WA Pro Panel Diagnostics',
                click: () => {
                  void collectPanelDiagnostics(
                    BrowserWindow.getFocusedWindow(),
                    'application-menu'
                  );
                },
              },
              {
                label: 'Toggle WA Pro Panel Developer Tools',
                accelerator:
                  process.platform === 'darwin'
                    ? 'Alt+Shift+Command+I'
                    : 'Ctrl+Shift+Alt+I',
                click: () => togglePanelDevTools(),
              },
              {
                label: 'Enable WA Pro Debug Logging',
                type: 'checkbox',
                checked: shouldEnableDebug(),
                enabled: !hasDebugOverride(),
                click: (menuItem) => {
                  setDebugEnabled(menuItem.checked);
                },
              },
            ]
          : []),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
      ],
    }
  );

  if (process.platform !== 'darwin') {
    template.push({
      id: 'help-menu',
      label: 'Help',
      submenu: createVersionMenuItems(),
    });
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function installEditContextMenu(targetWebContents) {
  targetWebContents.on('context-menu', (_event, parameters) => {
    const editFlags = parameters.editFlags || {};
    const hasSelection =
      typeof parameters.selectionText === 'string' &&
      parameters.selectionText.length > 0;
    const template = [];
    const appendSeparator = () => {
      if (
        template.length > 0 &&
        template[template.length - 1].type !== 'separator'
      ) {
        template.push({ type: 'separator' });
      }
    };

    if (parameters.isEditable) {
      if (editFlags.canUndo) {
        template.push({
          label: 'Undo',
          click: () => targetWebContents.undo(),
        });
      }
      if (editFlags.canRedo) {
        template.push({
          label: 'Redo',
          click: () => targetWebContents.redo(),
        });
      }
      appendSeparator();
      if (editFlags.canCut) {
        template.push({
          label: 'Cut',
          click: () => targetWebContents.cut(),
        });
      }
    }

    if (hasSelection && editFlags.canCopy !== false) {
      template.push({
        label: 'Copy',
        click: () => targetWebContents.copy(),
      });
    }

    if (parameters.isEditable && editFlags.canPaste) {
      template.push({
        label: 'Paste',
        click: () => targetWebContents.paste(),
      });
    }

    if (parameters.isEditable && editFlags.canSelectAll) {
      appendSeparator();
      template.push({
        label: 'Select All',
        click: () => targetWebContents.selectAll(),
      });
    }

    if (template[template.length - 1]?.type === 'separator') {
      template.pop();
    }
    if (template.length === 0) {
      return;
    }

    Menu.buildFromTemplate(template).popup({
      window:
        BrowserWindow.fromWebContents(targetWebContents) ||
        mainWindow ||
        undefined,
    });
  });
}

function isValidBridgeMessage(message) {
  return (
    message &&
    typeof message === 'object' &&
    typeof message.type === 'string' &&
    message.type.length > 0 &&
    message.type.length <= 128
  );
}

function normalizePanelBounds(rawBounds) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return null;
  }

  return toPanelViewBounds(
    rawBounds,
    mainWindow.getContentBounds(),
    mainWindow.webContents.getZoomFactor()
  );
}

function updatePanelBounds() {
  if (!panelView || panelView.webContents.isDestroyed()) return;
  const bounds = normalizePanelBounds(lastPanelBounds);
  if (bounds) panelView.setBounds(bounds);
}

function synchronizeDesktopZoom(source) {
  if (
    !mainWindow || mainWindow.isDestroyed() ||
    !panelView || panelView.webContents.isDestroyed()
  ) {
    return;
  }
  synchronizeZoomFactor(source, [mainWindow.webContents, panelView.webContents]);
  updatePanelBounds();
}

// Only the panel page itself (top-level document, extension panel/index.html) may run Google sign-in.
function isTrustedPanelFrame(event) {
  if (!panelView || panelView.webContents.isDestroyed() || !desktopExtension) return false;
  if (event.sender !== panelView.webContents) return false;
  const frame = event.senderFrame;
  if (!frame || frame !== panelView.webContents.mainFrame || typeof frame.url !== 'string') return false;
  try {
    // chrome-extension: URLs have an opaque origin ("null"), so compare scheme, extension ID
    // (host) and path explicitly.
    const url = new URL(frame.url);
    const panel = new URL('panel/index.html', desktopExtension.url);
    return url.protocol === panel.protocol && url.host === panel.host && url.host !== '' && url.pathname === panel.pathname;
  } catch {
    return false;
  }
}

// The panel request that owns the running Google flow.
let activeGoogleRequestId = null;

function installGoogleSignInBridge() {
  // Report whether a valid desktop client ID is configured without exposing the ID.
  ipcMain.handle(GOOGLE_OAUTH_STATUS_CHANNEL, (event) => {
    if (!isTrustedPanelFrame(event)) {
      return { ok: false, configured: false, error: 'forbidden' };
    }
    return getDesktopGoogleStatus();
  });

  // Google sign-in for the panel (system browser, loopback + PKCE).
  ipcMain.handle(GOOGLE_OAUTH_CHANNEL, async (event, request) => {
    if (!isTrustedPanelFrame(event)) {
      return { ok: false, error: 'forbidden' };
    }
    const clientId = resolveDesktopClientId();
    if (!clientId) {
      return { ok: false, error: 'not_configured' };
    }
    // The flow belongs to this request and panel document: closing or reloading the panel, or a
    // cancel for this request id, stops it. A new request replaces (cancels) the previous one.
    const requestId = typeof request?.requestId === 'string' ? request.requestId : null;
    activeGoogleRequestId = requestId;
    const owner = event.sender;
    // A new document (not an in-page route change) means the requesting page is gone.
    const cancelOnLeave = (_navEvent, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) cancelActiveFlow();
    };
    // A crashed panel renderer cannot receive the result either.
    owner.once('destroyed', cancelActiveFlow);
    owner.once('render-process-gone', cancelActiveFlow);
    owner.on('did-start-navigation', cancelOnLeave);
    try {
      const result = await authorizeWithLoopback({
        clientId,
        openExternal: (url) => shell.openExternal(url),
        loginHint: typeof request?.loginHint === 'string' ? request.loginHint : undefined,
      });
      return { ok: true, ...result };
    } catch (error) {
      return { ok: false, error: error?.reason || 'failed' };
    } finally {
      // A request that was replaced by a newer one does not touch the window.
      const stillCurrent = activeGoogleRequestId === requestId;
      if (stillCurrent) activeGoogleRequestId = null;
      if (!owner.isDestroyed()) {
        owner.removeListener('destroyed', cancelActiveFlow);
        owner.removeListener('render-process-gone', cancelActiveFlow);
        owner.removeListener('did-start-navigation', cancelOnLeave);
      }
      if (stillCurrent && mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    }
  });

  // The panel closed its sign-in dialog: stop waiting for the browser.
  ipcMain.on(GOOGLE_OAUTH_CANCEL_CHANNEL, (event, message) => {
    if (!isTrustedPanelFrame(event)) return;
    if (activeGoogleRequestId && message?.requestId === activeGoogleRequestId) cancelActiveFlow();
  });
}

function installNativeBridge() {
  ipcMain.on(ZOOM_CHANGED_CHANNEL, (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender.isDestroyed()) return;
    const fromHost = (
      event.sender === mainWindow.webContents &&
      isAllowedWhatsAppUrl(event.sender.getURL())
    );
    const fromPanel = (
      panelViewReady && panelView && desktopExtension &&
      event.sender === panelView.webContents &&
      event.sender.getURL().startsWith(desktopExtension.url)
    );
    if (!fromHost && !fromPanel) return;

    // Read the native zoom at delivery time, never a renderer-supplied value.
    // This also prevents stale resize messages from undoing a newer zoom.
    synchronizeDesktopZoom(event.sender);
  });

  ipcMain.handle(SCREENSHOT_CHANNEL, async (event) => {
    if (
      !mainWindow ||
      event.sender !== mainWindow.webContents ||
      !isAllowedWhatsAppUrl(event.sender.getURL())
    ) {
      throw new Error('Screenshot request rejected.');
    }

    const image = await mainWindow.webContents.capturePage();
    return image.toDataURL();
  });

  ipcMain.on(PANEL_MESSAGE_CHANNEL, (event, message) => {
    if (
      shouldDiagnosePanel() &&
      message?.type !== 'WA_REQUEST' &&
      message?.type !== 'WA_RESPONSE'
    ) {
      console.info(
        `WA Pro host-to-panel IPC received: ${message?.type || 'invalid'} from ${event.sender.getURL()}`
      );
    }

    if (
      !mainWindow ||
      event.sender !== mainWindow.webContents ||
      !isAllowedWhatsAppUrl(event.sender.getURL()) ||
      !isValidBridgeMessage(message)
    ) {
      return;
    }

    const incomingUserId =
      message.type === 'WA_INJECT_READY'
        ? message.payload?.user?.id
        : null;
    if (
      typeof incomingUserId === 'string' &&
      incomingUserId.length > 0 &&
      incomingUserId !== panelUserId &&
      panelView &&
      !panelView.webContents.isDestroyed()
    ) {
      panelUserId = incomingUserId;
      panelViewReady = false;
      pendingPanelMessages.push(message);
      void panelView.webContents.loadURL(
        createPanelUrl(incomingUserId)
      );
      return;
    }

    if (
      !panelView ||
      panelView.webContents.isDestroyed() ||
      !panelViewReady
    ) {
      pendingPanelMessages.push(message);
      return;
    }

    panelView.webContents.send(PANEL_MESSAGE_CHANNEL, message);
  });

  ipcMain.on(PANEL_TO_HOST_CHANNEL, (event, message) => {
    if (
      shouldDiagnosePanel() &&
      message?.type !== 'WA_REQUEST' &&
      message?.type !== 'WA_RESPONSE'
    ) {
      console.info(
        `WA Pro panel-to-host IPC received: ${message?.type || 'invalid'}`
      );
    }

    if (
      !panelView ||
      event.sender !== panelView.webContents ||
      !mainWindow ||
      mainWindow.isDestroyed() ||
      !isValidBridgeMessage(message)
    ) {
      return;
    }

    mainWindow.webContents.send(PANEL_TO_HOST_DELIVERY_CHANNEL, message);
  });

  ipcMain.on(PANEL_VIEW_STATE_CHANNEL, (event, state) => {
    if (shouldDiagnosePanel()) {
      console.info(
        `WA Pro panel view state received: ${JSON.stringify(state)} from ${event.sender.getURL()}`
      );
    }

    if (
      !mainWindow ||
      event.sender !== mainWindow.webContents ||
      !isAllowedWhatsAppUrl(event.sender.getURL()) ||
      !panelView ||
      panelView.webContents.isDestroyed()
    ) {
      return;
    }

    const bounds = normalizePanelBounds(state?.bounds);
    if (bounds) {
      lastPanelBounds = state.bounds;
      synchronizeZoomFactor(mainWindow.webContents, [panelView.webContents]);
      panelView.setBounds(bounds);
    }
    panelView.setVisible(state?.visible === true);
  });
}

function finishSmokeTest(success, details) {
  if (smokeTestFinished) {
    return;
  }

  smokeTestFinished = true;
  clearTimeout(smokeTestTimer);

  const prefix = success
    ? 'WA_PRO_DESKTOP_SMOKE_OK'
    : 'WA_PRO_DESKTOP_SMOKE_FAILED';
  const serializedDetails = JSON.stringify(details);

  if (success) {
    console.info(`${prefix} ${serializedDetails}`);
  } else {
    console.error(`${prefix} ${serializedDetails}`);
    process.exitCode = 1;
  }

  setTimeout(() => app.quit(), 250);
}

async function verifyContentInjection(window) {
  try {
    const injectionResult = await window.webContents.executeJavaScript(`
      new Promise((resolve) => {
        const deadline = Date.now() + 30000;
        const check = () => {
          const wppScript = document.getElementById('wa-plus-wpp-script');
          const injectScript = document.getElementById('wa-plus-inject-script');
          if (wppScript || injectScript) {
            resolve({
              url: location.href,
              title: document.title,
              readyState: document.readyState,
              userAgent: navigator.userAgent,
              userAgentBrands: navigator.userAgentData?.brands || [],
              unsupportedBrowserPage:
                document.body.innerText.includes('WhatsApp works with Google Chrome'),
              desktopMarker: document.documentElement.dataset.waProDesktop === 'true',
              wppScriptFound: Boolean(wppScript),
              injectScriptFound: Boolean(injectScript),
              wppRuntimeFound: Boolean(window.WPP)
            });
            return;
          }

          if (Date.now() >= deadline) {
            resolve({
              url: location.href,
              title: document.title,
              readyState: document.readyState,
              userAgent: navigator.userAgent,
              userAgentBrands: navigator.userAgentData?.brands || [],
              unsupportedBrowserPage:
                document.body.innerText.includes('WhatsApp works with Google Chrome'),
              desktopMarker: document.documentElement.dataset.waProDesktop === 'true',
              wppScriptFound: false,
              injectScriptFound: false,
              wppRuntimeFound: Boolean(window.WPP)
            });
            return;
          }

          setTimeout(check, 250);
        };
        check();
      })
    `);

    const screenshotResult = await window.webContents.executeJavaScript(`
      new Promise((resolve) => {
        const requestId = 'smoke-' + Date.now();
        const timeout = setTimeout(() => {
          window.removeEventListener('message', handleResponse);
          resolve({ success: false, error: 'Screenshot bridge timed out.' });
        }, 15000);
        const handleResponse = (event) => {
          if (
            event.source !== window ||
            event.origin !== location.origin ||
            event.data?.channel !== 'WA_PRO_DESKTOP_BRIDGE' ||
            event.data?.type !== 'CAPTURE_SCREENSHOT_RESPONSE' ||
            event.data?.requestId !== requestId
          ) {
            return;
          }

          clearTimeout(timeout);
          window.removeEventListener('message', handleResponse);
          resolve({
            success: event.data.success === true,
            pngDataUrlFound:
              typeof event.data.dataUrl === 'string' &&
              event.data.dataUrl.startsWith('data:image/png;base64,'),
            error: event.data.error
          });
        };

        window.addEventListener('message', handleResponse);
        window.postMessage(
          {
            channel: 'WA_PRO_DESKTOP_BRIDGE',
            type: 'CAPTURE_SCREENSHOT_REQUEST',
            requestId
          },
          location.origin
        );
      })
    `);

    const panelResult = await verifyPanelRuntime();
    const result = {
      ...injectionResult,
      screenshotBridgeSucceeded:
        screenshotResult.success && screenshotResult.pngDataUrlFound,
      screenshotBridgeError: screenshotResult.error,
      panelRuntime: panelResult,
    };

    finishSmokeTest(
      isAllowedWhatsAppUrl(result.url) &&
        result.desktopMarker &&
        result.wppScriptFound &&
        !result.unsupportedBrowserPage &&
        result.screenshotBridgeSucceeded &&
        panelResult.rootChildCount > 0,
      result
    );
  } catch (error) {
    finishSmokeTest(false, {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function verifyPanelRuntime() {
  if (!desktopSession || !desktopExtension) {
    return {
      rootChildCount: 0,
      error: 'Desktop extension is unavailable.',
    };
  }

  const consoleErrors = [];
  const panelWindow = new BrowserWindow({
    width: 1000,
    height: 700,
    show: false,
    webPreferences: {
      session: desktopSession,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      devTools: true,
    },
  });

  panelWindow.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 'warning') {
      consoleErrors.push({
        level: event.level,
        message: event.message,
        source: event.sourceId,
        line: event.lineNumber,
      });
    }
  });

  try {
    await panelWindow.loadURL(
      createPanelUrl('desktop-smoke')
    );
    await new Promise((resolve) => setTimeout(resolve, 2_000));

    return await panelWindow.webContents.executeJavaScript(`
      ({
        url: location.href,
        title: document.title,
        readyState: document.readyState,
        rootChildCount: document.getElementById('root')?.childElementCount || 0,
        bodyText: document.body.innerText.slice(0, 500)
      })
    `).then((result) => ({
      ...result,
      consoleErrors,
    }));
  } catch (error) {
    return {
      rootChildCount: 0,
      consoleErrors,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    panelWindow.destroy();
  }
}

function createPanelView(window, targetSession, loadedExtension) {
  const view = new WebContentsView({
    webPreferences: {
      session: targetSession,
      preload: path.join(__dirname, 'panel-preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: shouldAllowDevTools(),
    },
  });

  panelViewReady = false;
  lastPanelBounds = null;
  panelUserId = null;
  pendingPanelMessages = [];
  window.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 1, height: 1 });
  view.setVisible(false);
  installEditContextMenu(view.webContents);

  view.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  view.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!navigationUrl.startsWith(loadedExtension.url)) {
      event.preventDefault();
      if (isAllowedExternalUrl(navigationUrl)) {
        void shell.openExternal(navigationUrl);
      }
    }
  });

  view.webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => {
    if (isMainFrame) {
      panelViewReady = false;
    }
  });

  view.webContents.on('did-finish-load', () => {
    synchronizeDesktopZoom(window.webContents);
    panelViewReady = true;
    for (const message of pendingPanelMessages) {
      view.webContents.send(PANEL_MESSAGE_CHANNEL, message);
    }
    pendingPanelMessages = [];

    if (shouldDiagnosePanel()) {
      schedulePanelDiagnostics(window, 'panel-view-loaded');
    }

    if (shouldAutoOpenDevTools() && shouldEnableDebug()) {
      view.webContents.openDevTools({ mode: 'detach' });
    }
  });

  view.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
      if (isMainFrame) {
        console.error(
          `Failed to load WA Pro Panel ${validatedUrl}: ${errorCode} ${errorDescription}`
        );
      }
    }
  );

  view.webContents.on('console-message', (event) => {
    if (
      shouldEnableDebug() ||
      event.level === 'error' ||
      event.level === 'warning'
    ) {
      console.info(
        `[Panel ${event.level}] ${event.sourceId}:${event.lineNumber} ${event.message}`
      );
    }
  });

  view.webContents.on('before-input-event', (event, input) => {
    const isMacShortcut =
      process.platform === 'darwin' &&
      input.meta &&
      input.alt &&
      input.shift &&
      input.key.toLowerCase() === 'i';
    const isOtherPlatformShortcut =
      process.platform !== 'darwin' &&
      input.control &&
      input.alt &&
      input.shift &&
      input.key.toLowerCase() === 'i';

    if (isMacShortcut || isOtherPlatformShortcut) {
      event.preventDefault();
      togglePanelDevTools();
    }
  });

  return view;
}

function createMainWindow(targetSession) {
  const isDevelopment = getBuildChannel() === 'development';
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: !isSmokeTest(),
    title: isDevelopment ? 'WA Pro Dev' : 'WA Pro',
    backgroundColor: '#111b21',
    autoHideMenuBar: process.platform === 'darwin',
    icon: path.join(__dirname, '../resources/icons/icon.png'),
    webPreferences: {
      session: targetSession,
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: shouldAllowDevTools(),
    },
  });

  if (process.platform !== 'darwin') {
    window.setMenuBarVisibility(true);
  }

  installNavigationGuards(window);
  installDiagnostics(window);
  installDevToolsControls(window);
  installPanelDiagnostics(window);
  installEditContextMenu(window.webContents);
  window.webContents.setUserAgent(CHROME_USER_AGENT);
  panelView = createPanelView(window, targetSession, desktopExtension);
  window.on('resize', updatePanelBounds);
  window.webContents.on('did-finish-load', () => {
    synchronizeDesktopZoom(window.webContents);
  });

  window.on('closed', () => {
    if (panelView && !panelView.webContents.isDestroyed()) {
      panelView.webContents.close();
    }
    panelView = null;
    panelViewReady = false;
    lastPanelBounds = null;
    panelUserId = null;
    pendingPanelMessages = [];
    mainWindow = null;
  });

  if (isSmokeTest()) {
    window.webContents.once('did-finish-load', () => {
      void verifyContentInjection(window);
    });
  }

  void window.loadURL(getStartUrl(), {
    extraHeaders: 'cache-control: no-cache\npragma: no-cache',
  });
  return window;
}

async function startApplication() {
  const buildChannel = getBuildChannel();
  app.setAppUserModelId(getAppId());
  desktopSettings = loadDesktopSettings(app.getPath('userData'));

  desktopSession = session.fromPartition(getDesktopPartition());
  configureSession(desktopSession);
  const extensionPath = getExtensionPath();
  bundledExtensionVersion = readBundledExtensionVersion(extensionPath);
  desktopExtension = await loadDesktopExtension(desktopSession);

  installNativeBridge();
  installGoogleSignInBridge();
  installApplicationMenu();
  mainWindow = createMainWindow(desktopSession);
  initializeAutoUpdates({
    channel: buildChannel,
    distribution: getBuildDistribution(),
    bundledExtensionVersion,
    getMainWindow: () => mainWindow,
  });

  if (isSmokeTest()) {
    smokeTestTimer = setTimeout(() => {
      finishSmokeTest(false, { error: 'Smoke test timed out.' });
    }, SMOKE_TEST_TIMEOUT_MS);
  }
}

async function validateInstallation() {
  const requiredPaths = [
    process.execPath,
    path.join(process.resourcesPath, 'app.asar'),
    path.join(process.resourcesPath, 'extension', 'manifest.json'),
  ];
  const missingPaths = requiredPaths.filter(
    (requiredPath) => !fs.existsSync(requiredPath)
  );

  if (missingPaths.length > 0) {
    throw new Error(
      `Packaged installation is missing required files: ${missingPaths.join(', ')}`
    );
  }

  console.info(
    `WA_PRO_INSTALLATION_SMOKE_OK ${JSON.stringify({
      executable: process.execPath,
      resources: process.resourcesPath,
    })}`
  );
  app.exit(0);
}

configureApplicationIdentity();
const hasSingleInstanceLock =
  isInstallationSmokeTest() || app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) {
      return;
    }

    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }

    mainWindow.show();
    mainWindow.focus();
  });

  const start = isInstallationSmokeTest()
    ? validateInstallation
    : startApplication;
  app.whenReady().then(start).catch((error) => {
    console.error('WA Pro desktop failed to start:', error);
    process.exitCode = 1;
    app.exit(1);
  });
}

app.on('activate', () => {
  if (!mainWindow && desktopSession) {
    mainWindow = createMainWindow(desktopSession);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || isSmokeTest()) {
    app.quit();
  }
});

app.on('before-quit', () => {
  disposeAutoUpdates();
});
