'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_SETTINGS = Object.freeze({
  debugEnabled: false,
});

function getSettingsPath(userDataPath) {
  return path.join(userDataPath, 'desktop-settings.json');
}

function loadDesktopSettings(userDataPath) {
  try {
    const settings = JSON.parse(
      fs.readFileSync(getSettingsPath(userDataPath), 'utf8')
    );
    return {
      debugEnabled: settings.debugEnabled === true,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveDesktopSettings(userDataPath, settings) {
  const normalizedSettings = {
    debugEnabled: settings.debugEnabled === true,
  };
  const settingsPath = getSettingsPath(userDataPath);
  const temporaryPath = `${settingsPath}.tmp`;

  fs.mkdirSync(userDataPath, { recursive: true });
  fs.writeFileSync(
    temporaryPath,
    `${JSON.stringify(normalizedSettings, null, 2)}\n`,
    'utf8'
  );
  fs.renameSync(temporaryPath, settingsPath);
  return normalizedSettings;
}

module.exports = {
  DEFAULT_SETTINGS,
  loadDesktopSettings,
  saveDesktopSettings,
};
