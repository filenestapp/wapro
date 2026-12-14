#!/usr/bin/env node

/**
 * WA Plus Extension - Distribution Package Creator
 *
 * Creates a distributable package containing:
 * - Extension files (from dist/)
 * - User installation script
 * - Installation instructions (README)
 *
 * Output: wa-plus-extension-package.zip
 *
 * Usage: node scripts/create-package.js
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
};

function log(message, color = 'reset') {
  const colorCode = colors[color] || colors.reset;
  console.log(`${colorCode}${message}${colors.reset}`);
}

function success(message) {
  log('✓ ' + message, 'green');
}

function info(message) {
  log('ℹ ' + message, 'cyan');
}

async function createPackage() {
  log('\n' + '='.repeat(60), 'bright');
  log('WA Plus Extension - Package Creator', 'bright');
  log('='.repeat(60) + '\n', 'bright');

  const packageDir = path.join(__dirname, '..', 'dist-package');
  const distDir = path.join(__dirname, '..', 'dist');

  // Clean and create package directory
  info('Creating package directory...');
  if (fs.existsSync(packageDir)) {
    fs.rmSync(packageDir, { recursive: true, force: true });
  }
  fs.mkdirSync(packageDir, { recursive: true });
  success('Package directory created\n');

  // Copy extension files
  info('Copying extension files...');
  const copyDirectory = (src, dest) => {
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
  };
  copyDirectory(distDir, packageDir);
  success('Extension files copied\n');

  // Copy installation script
  info('Copying installation script...');
  const installScript = fs.readFileSync(
    path.join(__dirname, 'user-install.js'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(packageDir, 'install.js'),
    installScript
  );
  success('Installation script copied\n');

  // Create platform-specific install scripts
  info('Creating platform-specific scripts...');

  // Windows batch file
  const windowsBatch = `@echo off
echo ======================================
echo WA Plus Extension - Installer
echo ======================================
echo.
echo Installing WA Plus Extension...
echo.

node install.js

echo.
echo Press any key to exit...
pause > nul
`;
  fs.writeFileSync(path.join(packageDir, 'install.bat'), windowsBatch);

  // macOS/Linux shell script
  const unixShell = `#!/bin/bash

echo "======================================"
echo "WA Plus Extension - Installer"
echo "======================================"
echo ""
echo "Installing WA Plus Extension..."
echo ""

node install.js

echo ""
echo "Press Enter to exit..."
read
`;
  fs.writeFileSync(path.join(packageDir, 'install.sh'), unixShell);

  success('Platform-specific scripts created\n');

  // Create README
  info('Creating installation guide...');
  const readme = `# WA Plus Extension - Installation Guide

## Quick Installation

### Windows
1. Double-click \`install.bat\`
2. Follow the on-screen instructions
3. Chrome will open automatically
4. Enable "Developer Mode" in Chrome extensions page
5. Click "Load unpacked" and select the extension folder

### macOS / Linux
1. Open Terminal
2. Run: \`chmod +x install.sh && ./install.sh\`
3. Follow the on-screen instructions
4. Chrome will open automatically
5. Enable "Developer Mode" in Chrome extensions page
6. Click "Load unpacked" and select the extension folder

## Manual Installation

If the automatic installation doesn't work, you can install manually:

1. Extract this package (if compressed)
2. Open Chrome and navigate to \`chrome://extensions/\`
3. Enable "Developer Mode" (toggle in top right)
4. Click "Load unpacked"
5. Select this folder (the folder containing manifest.json)
6. The extension will be loaded and ready to use

## Requirements

- Google Chrome browser (latest version recommended)
- Node.js 16 or higher (for automatic installation)
- Administrator/sudo permissions may be required

## Troubleshooting

### Installation script doesn't run
- **Windows**: Right-click install.bat and select "Run as administrator"
- **macOS/Linux**: Run with sudo: \`sudo ./install.sh\`

### Chrome won't load the extension
- Ensure you have enabled "Developer Mode"
- Check that you selected the correct folder (contains manifest.json)
- Try restarting Chrome

### Extension doesn't work after loading
- Check Chrome console for errors (F12)
- Ensure WhatsApp Web is open
- Refresh the WhatsApp Web page

## Support

For issues or questions, please contact:
- Email: support@waplus.com
- Website: https://waplus.com
- Documentation: https://docs.waplus.com

## Version Information

Check the extension's manifest.json for version details.

---

**WA Plus Extension** - Enhance your WhatsApp Web experience
`;
  fs.writeFileSync(path.join(packageDir, 'README.txt'), readme);
  success('Installation guide created\n');

  // Make shell script executable
  try {
    fs.chmodSync(path.join(packageDir, 'install.sh'), '755');
    fs.chmodSync(path.join(packageDir, 'install.js'), '755');
  } catch (err) {
    // Ignore permission errors on Windows
  }

  // Create zip package
  info('Creating distribution package...');
  const packageName = 'wa-plus-extension-package';
  const zipPath = path.join(__dirname, '..', `${packageName}.zip`);

  // Remove old package if exists
  if (fs.existsSync(zipPath)) {
    fs.unlinkSync(zipPath);
  }

  // Create zip
  const platform = process.platform;
  try {
    if (platform === 'win32') {
      execSync(
        `powershell -Command "Compress-Archive -Path '${packageDir}\\*' -DestinationPath '${zipPath}' -Force"`,
        { stdio: 'inherit' }
      );
    } else {
      execSync(
        `cd "${path.dirname(packageDir)}" && zip -r "${zipPath}" "${path.basename(packageDir)}"`,
        { stdio: 'inherit' }
      );
    }
    success(`Package created: ${zipPath}\n`);
  } catch (err) {
    console.error('Could not create zip automatically:', err.message);
    info(`Package files are in: ${packageDir}`);
    info('You can manually zip this folder to distribute.\n');
  }

  // Create installation summary
  log('\n' + '='.repeat(60), 'bright');
  success('Package creation completed!');
  log('='.repeat(60) + '\n', 'bright');

  info('Package contents:');
  log(`  ${packageDir}`, 'dim');

  info('\nDistributable file:');
  if (fs.existsSync(zipPath)) {
    log(`  ${zipPath}`, 'green');
  } else {
    log('  (zip creation failed, manual zip required)', 'yellow');
  }

  info('\nNext steps:');
  info('1. Test the installation by running install.js locally');
  info('2. Distribute the zip file to end users');
  info('3. Users can follow README.txt for installation instructions\n');

  info('Note: The package directory will be kept for inspection.');
  info(`You can delete it manually: ${packageDir}\n`);
}

// Run package creation
createPackage().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
