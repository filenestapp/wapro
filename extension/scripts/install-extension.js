#!/usr/bin/env node

/**
 * WA Plus Extension - Auto Install Script
 *
 * Automatically installs the extension in development mode:
 * 1. Builds the extension
 * 2. Copies files to Chrome extension directory
 * 3. Reloads the extension
 *
 * Supports: macOS and Windows
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const os = require('os');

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

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Get Chrome extension directory
function getChromeExtensionDir() {
  const extDir = CHROME_EXT_DIRS[platform];
  if (!extDir) {
    throw new Error(`Unsupported platform: ${platform}`);
  }
  return extDir;
}

// Find extension ID by name
function findExtensionId(extDir) {
  try {
    if (!fs.existsSync(extDir)) {
      throw new Error(`Chrome extensions directory not found: ${extDir}`);
    }

    const dirs = fs.readdirSync(extDir);

    for (const dir of dirs) {
      const manifestPath = path.join(extDir, dir, 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          if (manifest.name && manifest.name.includes('WA Pro')) {
            return dir;
          }
        } catch (e) {
          // Skip invalid manifest files
        }
      }
    }

    return null;
  } catch (error) {
    throw new Error(`Failed to find extension ID: ${error.message}`);
  }
}

// Install extension files
function installExtensionFiles(extDir, extId) {
  const targetDir = path.join(extDir, extId);
  const distDir = path.join(__dirname, '..', 'dist');

  info(`Installing to: ${targetDir}`);

  // Create target directory if it doesn't exist
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  // Copy all files from dist directory
  const copyDir = (src, dest) => {
    const entries = fs.readdirSync(src, { withFileTypes: true });

    for (const entry of entries) {
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);

      if (entry.isDirectory()) {
        if (!fs.existsSync(destPath)) {
          fs.mkdirSync(destPath, { recursive: true });
        }
        copyDir(srcPath, destPath);
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  };

  copyDir(distDir, targetDir);
  success('Files copied successfully');
}

// Reload extension using chrome.exe
function reloadExtension(extId) {
  try {
    const reloadUrl = `chrome://extensions/?id=${extId}`;

    info('Attempting to reload extension...');
    info(`Please open: ${reloadUrl}`);
    info('Then click the reload button on the extension card');

    if (isMac) {
      execSync(`open "${reloadUrl}"`, { stdio: 'inherit' });
    } else if (isWindows) {
      execSync(`start "" "${reloadUrl}"`, { stdio: 'inherit' });
    } else {
      info('Open the URL in Chrome browser to reload');
    }
  } catch (error) {
    warn(`Could not auto-open Chrome: ${error.message}`);
    info('Please manually open Chrome extensions page to reload');
  }
}

// Main installation function
async function install() {
  try {
    log('\n' + '='.repeat(60), 'bright');
    log('WA Plus Extension - Auto Install Script', 'bright');
    log('='.repeat(60) + '\n', 'bright');

    // Step 1: Build the extension
    info('Step 1: Building extension...');
    execSync('npm run build:dev', {
      stdio: 'inherit',
      cwd: path.join(__dirname, '..')
    });
    success('Build completed\n');

    // Step 2: Find extension ID
    info('Step 2: Finding extension ID...');
    const extDir = getChromeExtensionDir();
    let extId = findExtensionId(extDir);

    if (!extId) {
      warn('Extension not found in Chrome. Looking for existing installation...');

      // List all installed extensions for user to choose
      const dirs = fs.readdirSync(extDir);
      if (dirs.length > 0) {
        log('\nInstalled extensions:', 'yellow');
        dirs.forEach((dir, index) => {
          const manifestPath = path.join(extDir, dir, 'manifest.json');
          if (fs.existsSync(manifestPath)) {
            try {
              const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
              log(`  ${index + 1}. ${dir} - ${manifest.name || '(Unknown)'}`, 'dim');
            } catch (e) {
              log(`  ${index + 1}. ${dir}`, 'dim');
            }
          }
        });

        log('\n');
        const readline = require('readline');
        const answer = readline.question('Enter the extension ID to install (or press Enter to install as new): ');
        extId = answer.trim() || null;
      }

      if (!extId) {
        warn('No extension ID provided. You will need to load the extension manually.');
        info('\nTo install manually:');
        info('1. Open chrome://extensions/');
        info('2. Enable "Developer mode"');
        info('3. Click "Load unpacked"');
        info(`4. Select the directory: ${path.join(__dirname, '..', 'dist')}`);
        return;
      }
    } else {
      success(`Found extension: ${extId}\n`);
    }

    // Step 3: Install files
    info('Step 3: Installing extension files...');
    installExtensionFiles(extDir, extId);
    success('Installation completed\n');

    // Step 4: Reload extension
    info('Step 4: Reloading extension...');
    reloadExtension(extId);

    success('\n✨ Installation completed successfully!');
    info('The extension will now reload with your changes.\n');

  } catch (error) {
    error(`Installation failed: ${error.message}`);
    process.exit(1);
  }
}

// Run installation
install();
