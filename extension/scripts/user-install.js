#!/usr/bin/env node

/**
 * WA Plus Extension - User Installation Script
 *
 * This script is for end users to install the extension from a distribution package.
 * It will:
 * 1. Extract the extension package (if compressed)
 * 2. Copy files to Chrome extension directory
 * 3. Generate a unique extension ID
 * 4. Load the extension in Chrome
 *
 * Supports: macOS, Windows, and Linux
 *
 * Usage:
 *   node user-install.js [path-to-extension-zip-or-folder]
 *
 * Example:
 *   node user-install.js wa-plus-extension.zip
 *   node user-install.js ./wa-plus-extension
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ANSI color codes for terminal output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
};

const platform = os.platform();
const isWindows = platform === 'win32';
const isMac = platform === 'darwin';

// Chrome extension directory paths
const CHROME_EXT_DIRS = {
  darwin: path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome', 'Default', 'Extensions'),
  win32: path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data', 'Default', 'Extensions'),
  linux: path.join(os.homedir(), '.config', 'google-chrome', 'Default', 'Extensions'),
};

function log(message, color = 'reset') {
  const colorCode = colors[color] || colors.reset;
  console.log(`${colorCode}${message}${colors.reset}`);
}

function success(message) {
  log('✓ ' + message, 'green');
}

function error(message) {
  log('✗ ' + message, 'red');
}

function info(message) {
  log('ℹ ' + message, 'cyan');
}

function warn(message) {
  log('⚠ ' + message, 'yellow');
}

// Generate unique extension ID
function generateExtensionId() {
  // Chrome extension IDs are 32-character base64 strings
  const bytes = crypto.randomBytes(16);
  let id = bytes.toString('base64')
    .replace(/\+/g, 'a')
    .replace(/\//g, 'a')
    .replace(/=/g, 'a')
    .substring(0, 32);

  // Convert to lowercase (Chrome uses lowercase letters a-p)
  id = id.toLowerCase().replace(/[q-z]/g, 'a');

  return id;
}

// Get Chrome extension directory
function getChromeExtensionDir() {
  const extDir = CHROME_EXT_DIRS[platform];
  if (!extDir) {
    throw new Error(`Unsupported platform: ${platform}`);
  }
  return extDir;
}

// Extract zip file (requires unzip command)
function extractZip(zipPath, extractTo) {
  info(`Extracting: ${zipPath}`);

  try {
    if (isMac || !isWindows) {
      // macOS/Linux: use unzip command
      execSync(`unzip -q "${zipPath}" -d "${extractTo}"`, { stdio: 'inherit' });
    } else if (isWindows) {
      // Windows: use PowerShell Expand-Archive
      execSync(`powershell -Command "Expand-Archive -Path '${zipPath}' -DestinationPath '${extractTo}' -Force"`, { stdio: 'inherit' });
    }
    success('Extraction completed');
  } catch (err) {
    throw new Error(`Failed to extract zip file: ${err.message}. Please ensure unzip/PowerShell is available.`);
  }
}

// Copy directory recursively
function copyDirectory(src, dest) {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }

  const entries = fs.readdirSync(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);

    if (entry.isDirectory()) {
      copyDirectory(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// Install extension files
function installExtensionFiles(sourcePath, extDir, extId) {
  const targetDir = path.join(extDir, extId);

  info(`Installing to: ${targetDir}`);

  // Create target directory
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  // Copy files
  copyDirectory(sourcePath, targetDir);
  success('Files copied successfully');

  return targetDir;
}

// Load extension in Chrome
function loadExtensionInChrome(extId) {
  try {
    info('Opening Chrome extensions page...');
    const extensionsUrl = 'chrome://extensions/';

    if (isMac) {
      execSync(`open "${extensionsUrl}"`, { stdio: 'inherit' });
    } else if (isWindows) {
      execSync(`start "" chrome "${extensionsUrl}"`, { stdio: 'inherit' });
    } else {
      execSync(`xdg-open "${extensionsUrl}"`, { stdio: 'inherit' });
    }

    success('Chrome extensions page opened');
    info('\n📋 Final steps:');
    info('1. Enable "Developer mode" (toggle in top right)');
    info('2. Click "Load unpacked" button');
    info('3. Select the extension folder:');
    info(`   ${path.join(getChromeExtensionDir(), extId)}`);
    info('4. The extension will be loaded and ready to use\n');

  } catch (err) {
    warn(`Could not open Chrome automatically: ${err.message}`);
    info('\nPlease manually open Chrome and navigate to chrome://extensions/');
    info('Then follow the steps above to load the extension.\n');
  }
}

// Validate extension package
function validateExtensionPackage(packagePath) {
  const manifestPath = path.join(packagePath, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Invalid extension package: manifest.json not found in ${packagePath}`);
  }

  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    info(`Extension: ${manifest.name || 'WA Plus Extension'}`);
    info(`Version: ${manifest.version || 'unknown'}`);
  } catch (err) {
    throw new Error(`Invalid manifest.json: ${err.message}`);
  }
}

// Main installation function
async function install() {
  try {
    log('\n' + '='.repeat(60), 'bright');
    log('WA Plus Extension - User Installation', 'bright');
    log('='.repeat(60) + '\n', 'bright');

    // Get package path from command line or current directory
    let packagePath = process.argv[2];

    if (!packagePath) {
      // No argument provided, look for zip file in current directory
      const cwdFiles = fs.readdirSync(process.cwd());
      const zipFile = cwdFiles.find(f =>
        f.startsWith('wa-plus-extension') &&
        (f.endsWith('.zip') || f.endsWith('.ZIP'))
      );

      if (zipFile) {
        packagePath = path.join(process.cwd(), zipFile);
        info(`Found package: ${zipFile}`);
      } else {
        // Check if current directory contains manifest.json
        if (fs.existsSync(path.join(process.cwd(), 'manifest.json'))) {
          packagePath = process.cwd();
          info(`Using current directory as extension source`);
        } else {
          error('No extension package found.');
          info('\nUsage:');
          info('  node user-install.js [path-to-zip-or-folder]');
          info('\nExample:');
          info('  node user-install.js wa-plus-extension.zip');
          info('  node user-install.js ./wa-plus-extension');
          process.exit(1);
        }
      }
    }

    // Resolve to absolute path
    packagePath = path.resolve(packagePath);
    let sourcePath = packagePath;
    let isZip = packagePath.toLowerCase().endsWith('.zip');

    // Step 1: Extract if zip
    if (isZip) {
      info('\nStep 1: Extracting extension package...');
      const tempDir = path.join(os.tmpdir(), 'wa-plus-extension-' + Date.now());
      extractZip(packagePath, tempDir);

      // Find the actual extension directory (might be in a subdirectory)
      const extractedFiles = fs.readdirSync(tempDir);
      if (extractedFiles.length === 1 && fs.statSync(path.join(tempDir, extractedFiles[0])).isDirectory()) {
        sourcePath = path.join(tempDir, extractedFiles[0]);
      } else {
        sourcePath = tempDir;
      }
      success('Extraction completed\n');
    } else {
      info('\nStep 1: Validating extension package...');
    }

    // Step 2: Validate package
    info('Step 2: Validating extension package...');
    validateExtensionPackage(sourcePath);
    success('Validation passed\n');

    // Step 3: Check Chrome extensions directory
    info('Step 3: Checking Chrome installation...');
    const extDir = getChromeExtensionDir();

    if (!fs.existsSync(extDir)) {
      warn(`Chrome extensions directory not found: ${extDir}`);
      info('Please ensure Google Chrome is installed and has been opened at least once.');
      process.exit(1);
    }
    success('Chrome installation detected\n');

    // Step 4: Generate extension ID
    info('Step 4: Generating extension ID...');
    const extId = generateExtensionId();
    success(`Extension ID: ${extId}\n`);

    // Step 5: Install files
    info('Step 5: Installing extension files...');
    const targetDir = installExtensionFiles(sourcePath, extDir, extId);
    success('Installation completed\n');

    // Step 6: Load extension in Chrome
    info('Step 6: Loading extension in Chrome...');
    loadExtensionInChrome(extId);

    log('\n' + '='.repeat(60), 'bright');
    success('✨ Installation completed successfully!');
    log('='.repeat(60) + '\n', 'bright');

    info('Extension location:');
    log(`  ${targetDir}\n`, 'dim');

    info('Support:');
    log('  For issues or questions, please contact the extension provider.\n', 'dim');

  } catch (err) {
    error(`Installation failed: ${err.message}\n`);
    info('Troubleshooting:');
    info('1. Ensure Chrome is installed and has been opened at least once');
    info('2. Check that you have permissions to write to Chrome directories');
    info('3. Verify the extension package is not corrupted');
    info('4. Try running as administrator (Windows) or with sudo (macOS/Linux)\n');
    process.exit(1);
  }
}

// Run installation
install();
