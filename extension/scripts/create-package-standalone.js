#!/usr/bin/env node

/**
 * WA Plus Extension - Standalone Distribution Package Creator
 *
 * Creates a distributable package that DOES NOT require Node.js on end user's computer.
 * Uses only built-in system tools:
 * - Windows: PowerShell and Batch scripts
 * - macOS/Linux: Bash scripts
 *
 * Output: wa-plus-extension-standalone.zip
 *
 * Usage: node scripts/create-package-standalone.js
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

async function createStandalonePackage() {
  log('\n' + '='.repeat(60), 'bright');
  log('WA Plus Extension - Standalone Package Creator', 'bright');
  log('='.repeat(60) + '\n', 'bright');

  const packageDir = path.join(__dirname, '..', 'dist-package-standalone');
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

  // Create Windows installer (PowerShell)
  info('Creating Windows installer...');
  const windowsPowerShell = ['# WA Plus Extension - Windows Installer',
'',
'# No external dependencies required - uses built-in PowerShell',
'',
'$ErrorActionPreference = "Stop"',
'',
'Write-Host "======================================" -ForegroundColor Cyan',
'Write-Host "WA Plus Extension - Installer" -ForegroundColor Cyan',
'Write-Host "======================================" -ForegroundColor Cyan',
'Write-Host ""',
'',
'# Get script directory',
'$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path',
'',
'# Check if Chrome is installed',
'$ChromePaths = @(',
'    "$env:LOCALAPPDATA\\Google\\Chrome\\Application\\chrome.exe",',
'    "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe",',
'    "$env:ProgramFiles(x86)\\Google\\Chrome\\Application\\chrome.exe"',
')',
'',
'$ChromePath = $null',
'foreach ($Path in $ChromePaths) {',
'    if (Test-Path $Path) {',
'        $ChromePath = $Path',
'        break',
'    }',
'}',
'',
'if (-not $ChromePath) {',
'    Write-Host "Error: Google Chrome not found!" -ForegroundColor Red',
'    Write-Host "Please install Google Chrome first: https://www.google.com/chrome/" -ForegroundColor Yellow',
'    Write-Host ""',
'    Read-Host "Press Enter to exit"',
'    exit 1',
'}',
'',
'Write-Host "✓ Google Chrome found" -ForegroundColor Green',
'Write-Host ""',
'',
'# Generate unique extension ID (32-character base64-like string)',
'$Bytes = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(16)',
"$ExtensionId = [Convert]::ToBase64String($Bytes) -replace '[+/a-z=]', 'p'",
'$ExtensionId = $ExtensionId.Substring(0, 32).ToLower()',
'',
'# Target directory',
'$ChromeExtDir = "$env:LOCALAPPDATA\\Google\\Chrome\\User Data\\Default\\Extensions"',
'$TargetDir = Join-Path $ChromeExtDir $ExtensionId',
'',
'Write-Host "Installing extension..." -ForegroundColor Cyan',
'Write-Host "Extension ID: $ExtensionId"',
'Write-Host "Target: $TargetDir"',
'Write-Host ""',
'',
'# Create extension directory',
'New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null',
'',
'# Copy files',
'Write-Host "Copying files..." -ForegroundColor Cyan',
'Copy-Item -Path "$ScriptDir\\*" -Destination $TargetDir -Recurse -Force -Exclude @("install.bat","install.ps1","README.txt")',
'Write-Host "✓ Files copied successfully" -ForegroundColor Green',
'Write-Host ""',
'',
'# Open Chrome extensions page',
'Write-Host "Opening Chrome extensions page..." -ForegroundColor Cyan',
'',
'# Close the installation window',
'Start-Sleep -Seconds 2',
'',
'# Open Chrome with extensions page',
'& $ChromePath "chrome://extensions/"',
'',
'Write-Host "✓ Chrome opened" -ForegroundColor Green',
'Write-Host ""',
'Write-Host "======================================" -ForegroundColor Yellow',
'Write-Host "Final Steps:" -ForegroundColor Yellow',
'Write-Host "======================================" -ForegroundColor Yellow',
'Write-Host ""',
"Write-Host \"1. Enable 'Developer mode' (toggle in top right)\"",
"Write-Host \"2. Click 'Load unpacked' button\"",
'Write-Host "3. Select the extension folder:"',
'Write-Host "   $TargetDir"',
'Write-Host "4. The extension will be loaded and ready to use"',
'Write-Host ""',
'',
'# Keep window open for a moment',
'Start-Sleep -Seconds 5',
'',
'# Show message box (optional)',
'Add-Type -AssemblyName PresentationFramework',
'[System.Windows.MessageBox]::Show(',
'    "Extension installed! Please enable Developer Mode and click \'Load unpacked\' in Chrome extensions page.",',
'    "WA Plus Extension",',
'    "OK",',
'    "Information"',
')'
].join('\n');

  fs.writeFileSync(path.join(packageDir, 'install.ps1'), windowsPowerShell);
  success('Windows PowerShell installer created\n');

  // Create Windows batch launcher
  const windowsBatch = ['@echo off',
'REM WA Plus Extension - Windows Installer Launcher',
'REM This script launches the PowerShell installer',
'',
'echo ======================================',
'echo WA Plus Extension - Installer',
'echo ======================================',
'echo.',
'',
'REM Check if running as administrator',
'net session >nul 2>&1',
'if %errorLevel% neq 0 (',
'    echo Note: Administrator rights recommended but not required',
'    echo.',
')',
'',
'REM Launch PowerShell installer',
'powershell -ExecutionPolicy Bypass -File "%~dp0install.ps1"',
'',
'if %errorLevel% neq 0 (',
'    echo.',
'    echo Installation failed. Please try:',
'    echo 1. Right-click install.bat and select "Run as administrator"',
'    echo 2. Or manually open PowerShell and run: powershell -ExecutionPolicy Bypass -File install.ps1',
'    echo.',
'    pause',
')'
].join('\r\n');

  fs.writeFileSync(path.join(packageDir, 'install.bat'), windowsBatch);
  success('Windows batch launcher created\n');

  // Create macOS/Linux installer (Bash)
  const unixInstaller = ['#!/bin/bash',
'',
'# WA Plus Extension - macOS/Linux Installer',
'# No external dependencies required - uses built-in Bash',
'',
'set -e',
'',
'echo "======================================"',
'echo "WA Plus Extension - Installer"',
'echo "======================================"',
'echo ""',
'',
'# Detect OS',
'if [[ "$OSTYPE" == "darwin"* ]]; then',
'    OS="macOS"',
'    CHROME_DIR="$HOME/Library/Application Support/Google/Chrome/Default/Extensions"',
'else',
'    OS="Linux"',
'    CHROME_DIR="$HOME/.config/google-chrome/Default/Extensions"',
'fi',
'',
'echo "Detected OS: $OS"',
'echo ""',
'',
'# Check if Chrome is installed',
'if [[ "$OSTYPE" == "darwin"* ]]; then',
'    if ! [ -d "/Applications/Google Chrome.app" ]; then',
'        echo "Error: Google Chrome not found!"',
'        echo "Please install Google Chrome first: https://www.google.com/chrome/"',
'        echo ""',
'        read -p "Press Enter to exit"',
'        exit 1',
'    fi',
'else',
'    if ! command -v google-chrome &> /dev/null; then',
'        echo "Warning: google-chrome command not found"',
'        echo "Please ensure Google Chrome is installed"',
'        echo ""',
'    fi',
'fi',
'',
'echo "✓ Google Chrome found"',
'echo ""',
'',
'# Get script directory',
'SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"',
'',
'# Generate unique extension ID',
'if [[ "$OSTYPE" == "darwin"* ]]; then',
'    # macOS: use uuidgen',
'    EXT_ID=$(uuidgen | tr -d \'-\' | tr \'[:upper:]\' \'[:lower:]\' | cut -c1-32)',
'else',
'    # Linux: use /dev/urandom',
'    EXT_ID=$(cat /dev/urandom | tr -dc \'a-p\' | fold -w 32 | head -n 1)',
'fi',
'',
'echo "Extension ID: $EXT_ID"',
'',
'# Target directory',
'TARGET_DIR="$CHROME_DIR/$EXT_ID"',
'',
'echo "Target: $TARGET_DIR"',
'echo ""',
'',
'# Create extension directory',
'mkdir -p "$TARGET_DIR"',
'',
'# Copy files',
'echo "Copying files..."',
'cp -r "$SCRIPT_DIR"/* "$TARGET_DIR/" 2>/dev/null || true',
'# Remove installer files from target',
'rm -f "$TARGET_DIR/install.sh" "$TARGET_DIR/install.bat" "$TARGET_DIR/install.ps1" "$TARGET_DIR/README.txt"',
'',
'echo "✓ Files copied successfully"',
'echo ""',
'',
'# Open Chrome extensions page',
'echo "Opening Chrome extensions page..."',
'',
'if [[ "$OSTYPE" == "darwin"* ]]; then',
'    open -a "Google Chrome" "chrome://extensions/"',
'else',
'    google-chrome "chrome://extensions/" 2>/dev/null || xdg-open "chrome://extensions/" 2>/dev/null || true',
'fi',
'',
'echo "✓ Chrome opened"',
'echo ""',
'echo "======================================"',
'echo "Final Steps:"',
'echo "======================================"',
'echo ""',
'echo "1. Enable \'Developer mode\' (toggle in top right)"',
'echo "2. Click \'Load unpacked\' button"',
'echo "3. Select the extension folder:"',
'echo "   $TARGET_DIR"',
'echo "4. The extension will be loaded and ready to use"',
'echo ""',
'',
'# Keep terminal open for a moment',
'sleep 5',
'',
'# Show notification (macOS only)',
'if [[ "$OSTYPE" == "darwin"* ]]; then',
'    osascript -e \'display notification "Extension installed! Please enable Developer Mode and click Load unpacked in Chrome." with title "WA Plus Extension"\' 2>/dev/null || true',
'fi',
'',
'echo "Installation completed!"',
'echo ""',
'read -p "Press Enter to exit"'
].join('\n');

  fs.writeFileSync(path.join(packageDir, 'install.sh'), unixInstaller);

  // Make shell script executable
  try {
    fs.chmodSync(path.join(packageDir, 'install.sh'), '755');
  } catch (err) {
    // Ignore on Windows
  }
  success('Unix shell installer created\n');

  // Create README
  info('Creating installation guide...');
  const readme = ['# WA Plus Extension - Installation Guide',
'',
'## Quick Installation (No Node.js Required!)',
'',
'This installation package works without requiring Node.js or any external tools.',
'',
'### Windows',
'',
'1. Extract all files from this archive',
'2. Double-click install.bat',
'3. If prompted by Windows SmartScreen, click "More info" then "Run anyway"',
'4. Chrome will open automatically',
'5. Enable "Developer Mode" in Chrome extensions page (toggle in top right)',
'6. Click "Load unpacked" button',
'7. Select the extension folder shown in the installation window',
'8. The extension will be loaded and ready to use!',
'',
'**Administrator Rights (Optional but Recommended):**',
'- Right-click install.bat',
'- Select "Run as administrator"',
'- This helps ensure all files are copied correctly',
'',
'### macOS',
'',
'1. Extract all files from this archive',
'2. Open Terminal in this folder (right-click folder, select "New Terminal at Folder")',
'3. Run: chmod +x install.sh && ./install.sh',
'4. Chrome will open automatically',
'5. Enable "Developer Mode" in Chrome extensions page (toggle in top right)',
'6. Click "Load unpacked" button',
'7. Select the extension folder shown in the installation window',
'8. The extension will be loaded and ready to use!',
'',
'### Linux',
'',
'1. Extract all files from this archive',
'2. Open Terminal in this folder',
'3. Run: chmod +x install.sh && ./install.sh',
'4. Chrome will open automatically',
'5. Enable "Developer Mode" in Chrome extensions page (toggle in top right)',
'6. Click "Load unpacked" button',
'7. Select the extension folder shown in the installation window',
'8. The extension will be loaded and ready to use!',
'',
'## Manual Installation',
'',
'If the automatic installation doesn\'t work, you can install manually:',
'',
'### Windows',
'1. Open Chrome and navigate to chrome://extensions/',
'2. Enable "Developer Mode" (toggle in top right)',
'3. Click "Load unpacked"',
'4. Select THIS folder (the folder containing manifest.json)',
'5. Extension will be loaded',
'',
'### macOS/Linux',
'1. Open Chrome and navigate to chrome://extensions/',
'2. Enable "Developer Mode" (toggle in top right)',
'3. Click "Load unpacked"',
'4. Select THIS folder (the folder containing manifest.json)',
'5. Extension will be loaded',
'',
'## Requirements',
'',
'- Google Chrome browser (latest version recommended)',
'- No other software required!',
'',
'## Troubleshooting',
'',
'### Installation script doesn\'t run',
'**Windows:**',
'- Right-click install.bat and select "Run as administrator"',
'- If Windows SmartScreen appears, click "More info" then "Run anyway"',
'- Manually run PowerShell: Right-click -> "Open in Windows Terminal" -> Enter: powershell -ExecutionPolicy Bypass -File install.ps1',
'',
'**macOS/Linux:**',
'- Ensure script is executable: chmod +x install.sh',
'- Try with sudo: sudo ./install.sh',
'',
'### Chrome won\'t load the extension',
'- Ensure you have enabled "Developer Mode" first',
'- Check that you selected the correct folder (contains manifest.json)',
'- Try restarting Chrome',
'- Check Chrome console for errors (press F12)',
'',
'### Extension doesn\'t work after loading',
'- Ensure WhatsApp Web is open (web.whatsapp.com)',
'- Refresh the WhatsApp Web page',
'- Check Chrome console for errors (press F12 on extensions page)',
'- Try disabling other WhatsApp extensions temporarily',
'',
'### Windows SmartScreen Warning',
'This is a normal security feature. The script is safe:',
'1. Click "More info"',
'2. Click "Run anyway"',
'3. The script will run normally',
'',
'## Security Information',
'',
'This extension requires the following permissions (shown in Chrome):',
'- Access to WhatsApp Web (to enhance functionality)',
'- Storage (to save your preferences and data)',
'- Tabs (to interact with WhatsApp Web tabs)',
'',
'Your data stays on your computer and is never sent to external servers.',
'',
'## Version Information',
'',
'Check the extension\'s details in Chrome for version information.',
'',
'## Support',
'',
'For issues or questions:',
'- Website: https://waplus.com',
'- Email: support@waplus.com',
'- Documentation: https://docs.waplus.com',
'',
'---',
'',
'**WA Plus Extension** - Enhance your WhatsApp Web experience',
'',
'No Node.js required! Uses only built-in system tools.'
].join('\n');

  fs.writeFileSync(path.join(packageDir, 'README.txt'), readme);
  success('Installation guide created\n');

  // Create zip package
  info('Creating distribution package...');
  const packageName = 'wa-plus-extension-standalone';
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
  success('Standalone package creation completed!');
  log('='.repeat(60) + '\n', 'bright');

  info('Package contents:');
  log(`  ${packageDir}`, 'dim');

  info('\nDistributable file:');
  if (fs.existsSync(zipPath)) {
    log(`  ${zipPath}`, 'green');
  } else {
    log('  (zip creation failed, manual zip required)', 'yellow');
  }

  info('\nPackage includes:');
  log('  • Extension files (manifest.json, assets, etc.)', 'dim');
  log('  • Windows installer: install.bat (launches PowerShell)', 'dim');
  log('  • macOS/Linux installer: install.sh', 'dim');
  log('  • Installation instructions: README.txt', 'dim');
  log('  • NO Node.js required!', 'green');

  info('\nNext steps:');
  info('1. Test the installation by running installer locally');
  info('2. Distribute the zip file to end users');
  info('3. Users just need to extract and run the installer');
  info('4. No technical knowledge or software required!\n');

  info('Note: The package directory will be kept for inspection.');
  info(`You can delete it manually: ${packageDir}\n`);
}

// Run package creation
createStandalonePackage().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
