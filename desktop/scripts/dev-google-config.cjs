'use strict';

const { spawnSync } = require('node:child_process');
const { readFileSync, statSync } = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const { resolveDesktopClientId } = require('../src/google-oauth.cjs');

// Only a linked checkout may fall back to its own repository's main checkout.
// An exported source tree must never search adjacent projects for credentials.
function primaryCheckout(root) {
  if (!statSync(path.join(root, '.git'), { throwIfNoEntry: false })?.isFile()) return;
  const git = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  });
  const common = git.stdout?.trim();
  if (git.status === 0 && common && path.basename(common) === '.git') {
    return path.dirname(common);
  }
}

function readLocalId(root) {
  try {
    const source = readFileSync(path.join(root, 'server', '.env.local'), 'utf8');
    // Never load server configuration into the desktop process environment.
    return parseEnv(source).GOOGLE_OAUTH_DESKTOP_CLIENT_ID;
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw new Error('Could not read the local desktop Google client ID.');
  }
}

// electron-builder invokes this hook before it copies package.json into app.asar.
module.exports = function beforePack({ packager }, env = process.env) {
  const metadata = packager.config.extraMetadata;
  if (metadata?.waProChannel !== 'development') return;
  const root = path.dirname(packager.projectDir);
  let id = env.WA_PRO_GOOGLE_DESKTOP_CLIENT_ID || env.GOOGLE_OAUTH_DESKTOP_CLIENT_ID;
  if (!id) id = readLocalId(root);
  if (id === undefined) {
    const main = primaryCheckout(root);
    if (main) id = readLocalId(main);
  }
  const clientId = resolveDesktopClientId({ WA_PRO_GOOGLE_DESKTOP_CLIENT_ID: id }, null);
  if (!clientId) {
    console.warn('WA Pro Dev: Google sign-in is unavailable. Configure a valid desktop client ID and rebuild.');
    return;
  }
  metadata.wapro = { ...metadata.wapro, googleDesktopClientId: clientId };
};
