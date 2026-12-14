'use strict';

function getPlatformToken(platform) {
  switch (platform) {
    case 'darwin':
      return 'Macintosh; Intel Mac OS X 10_15_7';
    case 'win32':
      return 'Windows NT 10.0; Win64; x64';
    default:
      return 'X11; Linux x86_64';
  }
}

function createChromeUserAgent(chromeVersion, platform) {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(chromeVersion)) {
    throw new Error(`Invalid Chromium version: ${chromeVersion}`);
  }

  return [
    `Mozilla/5.0 (${getPlatformToken(platform)})`,
    'AppleWebKit/537.36',
    '(KHTML, like Gecko)',
    `Chrome/${chromeVersion}`,
    'Safari/537.36',
  ].join(' ');
}

module.exports = {
  createChromeUserAgent,
  getPlatformToken,
};
