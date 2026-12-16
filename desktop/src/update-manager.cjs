'use strict';

const { app, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const fs = require('node:fs');
const path = require('node:path');

const UPDATE_CHECK_DELAY_MS = 15_000;
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const UPDATE_REMINDER_INTERVAL_MS = 4 * 60 * 60 * 1000;

let mainWindowProvider = () => null;
let updateChannel = 'development';
let updateDistribution = 'direct';
let extensionVersion = 'unknown';
let updateTimer = null;
let restartReminderTimer = null;
let updateCheckInProgress = false;
let initialized = false;
let manualCheckPending = false;
let notifiedVersion = null;
let downloadedUpdateInfo = null;
let updateDialogQueue = Promise.resolve();

function isProductionChannel() {
  return updateChannel === 'production';
}

function isMicrosoftStoreDistribution() {
  return updateDistribution === 'microsoft-store';
}

function getConfiguredUpdateUrl() {
  const rawUrl = process.env.WA_PRO_UPDATE_URL?.trim();
  if (!rawUrl) {
    return null;
  }

  try {
    const parsedUrl = new URL(rawUrl);
    return parsedUrl.protocol === 'https:' ? parsedUrl.href : null;
  } catch {
    return null;
  }
}

function hasPackagedUpdateConfiguration() {
  return fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
}

function canCheckForUpdates() {
  return (
    app.isPackaged &&
    isProductionChannel() &&
    !isMicrosoftStoreDistribution() &&
    (getConfiguredUpdateUrl() || hasPackagedUpdateConfiguration())
  );
}

function getDialogWindow() {
  const window = mainWindowProvider();
  return window && !window.isDestroyed() ? window : undefined;
}

async function showMessage(options) {
  const window = getDialogWindow();
  if (window) {
    await dialog.showMessageBox(window, options);
  } else {
    await dialog.showMessageBox(options);
  }
}

async function showMessageWithResult(options) {
  const window = getDialogWindow();
  return window
    ? dialog.showMessageBox(window, options)
    : dialog.showMessageBox(options);
}

function queueUpdateDialog(task) {
  updateDialogQueue = updateDialogQueue
    .then(task)
    .catch((error) => {
      console.error('WA Pro update dialog failed:', error);
    });
  return updateDialogQueue;
}

function clearRestartReminder() {
  if (restartReminderTimer) {
    clearTimeout(restartReminderTimer);
    restartReminderTimer = null;
  }
}

function scheduleRestartReminder() {
  clearRestartReminder();
  restartReminderTimer = setTimeout(() => {
    restartReminderTimer = null;
    if (downloadedUpdateInfo) {
      promptForUpdateRestart(downloadedUpdateInfo);
    }
  }, UPDATE_REMINDER_INTERVAL_MS);
}

function promptForUpdateRestart(info) {
  void queueUpdateDialog(async () => {
    const result = await showMessageWithResult({
      type: 'info',
      title: 'WA Pro Update Ready',
      message: `WA Pro ${info.version} is ready to install.`,
      detail:
        'This update includes the latest WA Pro extension and will be ' +
        'installed automatically the next time you quit WA Pro.',
      buttons: ['Restart and Update Now', 'Later'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });

    if (result.response === 0) {
      clearRestartReminder();
      autoUpdater.quitAndInstall(false, true);
      return;
    }
    scheduleRestartReminder();
  });
}

async function checkForUpdates({ manual = false } = {}) {
  if (!canCheckForUpdates()) {
    if (manual) {
      const reason = !app.isPackaged
        ? 'Automatic updates are available in packaged production builds.'
        : !isProductionChannel()
          ? 'Automatic updates are disabled for development builds.'
          : isMicrosoftStoreDistribution()
            ? 'Updates for this build are installed by Microsoft Store.'
          : 'No update feed is configured for this build.';
      await showMessage({
        type: 'info',
        title: 'WA Pro Updates',
        message: 'Update check is unavailable.',
        detail: reason,
      });
    }
    return null;
  }

  if (updateCheckInProgress) {
    if (manual) {
      await showMessage({
        type: 'info',
        title: 'WA Pro Updates',
        message: 'An update check is already in progress.',
      });
    }
    return null;
  }

  updateCheckInProgress = true;
  manualCheckPending = manual;
  try {
    return await autoUpdater.checkForUpdates();
  } catch (error) {
    manualCheckPending = false;
    console.error('WA Pro update check failed:', error);
    if (manual) {
      await showMessage({
        type: 'error',
        title: 'WA Pro Updates',
        message: 'Unable to check for updates.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
    return null;
  } finally {
    updateCheckInProgress = false;
  }
}

function initializeAutoUpdates({
  channel,
  distribution = 'direct',
  bundledExtensionVersion,
  getMainWindow,
}) {
  if (initialized) {
    return;
  }

  initialized = true;
  updateChannel = channel;
  updateDistribution = distribution;
  extensionVersion = bundledExtensionVersion;
  mainWindowProvider = getMainWindow;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = console;

  const configuredUpdateUrl = getConfiguredUpdateUrl();
  if (configuredUpdateUrl) {
    autoUpdater.setFeedURL({
      provider: 'generic',
      url: configuredUpdateUrl,
    });
  }

  autoUpdater.on('checking-for-update', () => {
    console.info(
      `Checking for a WA Pro update from app ${app.getVersion()} with extension ${extensionVersion}.`
    );
  });

  autoUpdater.on('update-available', (info) => {
    console.info(`WA Pro update ${info.version} is available; downloading in background.`);
    const wasManualCheck = manualCheckPending;
    manualCheckPending = false;
    if (wasManualCheck && notifiedVersion !== info.version) {
      notifiedVersion = info.version;
      void queueUpdateDialog(() =>
        showMessage({
          type: 'info',
          title: 'WA Pro Update Available',
          message: `WA Pro ${info.version} is downloading in the background.`,
          detail:
            'You can continue working; you will be prompted once the update is ready to install.',
          buttons: ['OK'],
          defaultId: 0,
          noLink: true,
        })
      );
    }
  });

  autoUpdater.on('update-not-available', (info) => {
    console.info(`WA Pro ${info.version} is up to date.`);
    notifiedVersion = null;
    if (manualCheckPending) {
      manualCheckPending = false;
      void showMessage({
        type: 'info',
        title: 'WA Pro Updates',
        message: 'WA Pro is up to date.',
        detail:
          `Desktop app: ${app.getVersion()}\n` +
          `Bundled extension: ${extensionVersion}`,
      });
    }
  });

  autoUpdater.on('download-progress', (progress) => {
    console.info(
      `Downloading WA Pro update: ${progress.percent.toFixed(1)}%`
    );
  });

  autoUpdater.on('update-downloaded', (info) => {
    downloadedUpdateInfo = info;
    clearRestartReminder();
    promptForUpdateRestart(info);
  });

  autoUpdater.on('error', (error) => {
    manualCheckPending = false;
    console.error('WA Pro automatic updater error:', error);
  });

  if (!canCheckForUpdates()) {
    return;
  }

  setTimeout(() => {
    void checkForUpdates();
  }, UPDATE_CHECK_DELAY_MS);

  updateTimer = setInterval(() => {
    void checkForUpdates();
  }, UPDATE_CHECK_INTERVAL_MS);
}

function disposeAutoUpdates() {
  if (updateTimer) {
    clearInterval(updateTimer);
    updateTimer = null;
  }
  clearRestartReminder();
  downloadedUpdateInfo = null;
}

function getVersionDetails() {
  return {
    appVersion: app.getVersion(),
    extensionVersion,
    channel: updateChannel,
    distribution: updateDistribution,
    automaticUpdatesEnabled: canCheckForUpdates(),
  };
}

module.exports = {
  checkForUpdates,
  disposeAutoUpdates,
  getVersionDetails,
  initializeAutoUpdates,
};
