# WA Plus Extension - Distribution Guide

This guide explains how to create and distribute the extension to end users.

## Overview

The distribution system offers two packaging options:

1. **package:dist** - Creates package with Node.js-based installer (user-install.js)
2. **package:standalone** - Creates package with system-only installers (NO Node.js required) ⭐

## Which Package to Use?

### Use `package:standalone` (Recommended) ⭐

**Best for most users because:**
- ✅ NO Node.js required on user's computer
- ✅ Uses only built-in system tools (PowerShell, Bash)
- ✅ Simpler installation process
- ✅ Works on any computer with Chrome installed
- ✅ Fewer compatibility issues

**Package name:** `wa-plus-extension-standalone.zip`

### Use `package:dist`

**For advanced users who have Node.js:**
- ⚠️ Requires Node.js 16+ on user's computer
- More flexible installation script
- Better error handling
- More features (zip extraction, etc.)

**Package name:** `wa-plus-extension-package.zip`

---

## Creating a Standalone Package (Recommended)

### Step 1: Build the Extension

```bash
npm run build:prod
```

This creates the production-ready extension files in the `dist/` directory.

### Step 2: Create Standalone Distribution Package

```bash
npm run package:standalone
```

This command:
1. Builds the extension (if not already built)
2. Creates a standalone distribution package
3. Generates `wa-plus-extension-standalone.zip`

The package includes:
- Extension files (manifest.json, assets, etc.)
- **Windows installer: install.bat** (launches PowerShell script)
- **macOS/Linux installer: install.sh** (Bash script)
- **Installation instructions: README.txt**
- **NO Node.js required!**

## Standalone Package Contents

```
wa-plus-extension-standalone/
├── manifest.json          # Extension manifest
├── assets/               # Extension assets
├── panel/                # Panel UI
├── content/              # Content scripts
├── install.bat           # Windows installer (PowerShell)
├── install.ps1           # PowerShell script (Windows)
├── install.sh            # Bash script (macOS/Linux)
└── README.txt            # Installation instructions
```

## User Installation (Standalone Package)

### Windows Users

1. Extract `wa-plus-extension-standalone.zip`
2. Double-click `install.bat`
3. If Windows SmartScreen appears, click "More info" then "Run anyway"
4. Chrome will open automatically
5. Enable "Developer Mode" (toggle in top right)
6. Click "Load unpacked" button
7. Select the extension folder shown in the installer
8. Extension is loaded and ready to use!

**Administrator Rights (Optional but Recommended):**
- Right-click `install.bat`
- Select "Run as administrator"

### macOS Users

1. Extract `wa-plus-extension-standalone.zip`
2. Open Terminal in the extracted folder
3. Run: `chmod +x install.sh && ./install.sh`
4. Chrome will open automatically
5. Enable "Developer Mode" (toggle in top right)
6. Click "Load unpacked" button
7. Select the extension folder shown in the installer
8. Extension is loaded and ready to use!

### Linux Users

1. Extract `wa-plus-extension-standalone.zip`
2. Open Terminal in the extracted folder
3. Run: `chmod +x install.sh && ./install.sh`
4. Chrome will open automatically
5. Enable "Developer Mode" (toggle in top right)
6. Click "Load unpacked" button
7. Select the extension folder shown in the installer
8. Extension is loaded and ready to use!

## Manual Installation (Fallback)

If automatic installation doesn't work, users can install manually:

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable "Developer Mode" (toggle in top right)
3. Click "Load unpacked"
4. Select the package folder (contains manifest.json)
5. Extension will be loaded

## How the Standalone Installers Work

### Windows (install.bat + install.ps1)

**install.bat:**
- Checks for administrator rights (optional)
- Launches PowerShell script with bypassed execution policy

**install.ps1:**
- Checks if Chrome is installed
- Generates unique 32-character Chrome extension ID
- Creates extension directory in Chrome's Extensions folder
- Copies all extension files
- Opens Chrome extensions page
- Displays popup with final instructions

**Requirements:**
- ✅ Windows 7 or later (PowerShell included)
- ✅ Google Chrome installed
- ✅ No external software needed!

### macOS/Linux (install.sh)

**install.sh:**
- Detects operating system (macOS or Linux)
- Checks if Chrome is installed
- Generates unique Chrome extension ID (using uuidgen on macOS, /dev/urandom on Linux)
- Creates extension directory in Chrome's Extensions folder
- Copies all extension files
- Opens Chrome extensions page
- Shows notification (macOS) or instructions (Linux)

**Requirements:**
- ✅ macOS 10.6+ or any Linux distribution
- ✅ Google Chrome installed
- ✅ No external software needed!

## Troubleshooting

### For Developers

**Package creation fails:**
```bash
# Check if dist/ directory exists
ls -la dist/

# Check if Node.js is installed
node --version

# Try building manually
npm run build:prod

# Then create package
node scripts/create-package-standalone.js
```

**Zip creation fails:**
- **Windows**: Ensure PowerShell is available (built-in since Windows 7)
- **Mac/Linux**: Ensure zip command is installed
- Manual alternative: Compress `dist-package-standalone/` folder manually

### For End Users

**Windows SmartScreen Warning:**
This is normal for unsigned scripts. The script is safe:
1. Click "More info"
2. Click "Run anyway"
3. Installation will proceed

**Installation script doesn't run:**
- **Windows**:
  - Right-click `install.bat` → "Run as administrator"
  - Manually run PowerShell: Right-click folder → "Open in Windows Terminal" → Enter: `powershell -ExecutionPolicy Bypass -File install.ps1`

- **macOS/Linux**:
  - Ensure script is executable: `chmod +x install.sh`
  - Try with sudo: `sudo ./install.sh`

**Chrome won't load extension:**
- Enable "Developer Mode" first
- Select the correct folder (contains manifest.json)
- Try restarting Chrome
- Check Chrome console for errors (press F12)

**Extension doesn't work after loading:**
- Ensure WhatsApp Web is open (web.whatsapp.com)
- Refresh the WhatsApp Web page
- Check Chrome console for errors (press F12)
- Try disabling other WhatsApp extensions temporarily

## Chrome Extension Directory Locations

The installers automatically use the correct directory:

- **macOS**: `~/Library/Application Support/Google/Chrome/Default/Extensions/`
- **Windows**: `%LOCALAPPDATA%\Google\Chrome\User Data\Default\Extensions\`
- **Linux**: `~/.config/google-chrome/Default/Extensions/`

## Distributing to End Users

### Option 1: Direct Download

1. Upload `wa-plus-extension-standalone.zip` to your website/server
2. Provide users with a download link
3. Users extract and run the appropriate installer

### Option 2: Email Distribution

1. Attach `wa-plus-extension-standalone.zip` to email (if <25MB)
2. Include brief installation instructions in email body
3. Users extract and run the installer

### Option 3: USB Drive / File Sharing

1. Copy `wa-plus-extension-standalone.zip` to USB drive or shared folder
2. Users can copy to their computer and install

## Security Considerations

1. **Package Integrity**: Consider code signing for executables
2. **HTTPS Distribution**: Always distribute over HTTPS when possible
3. **Verification**: Users should verify package source
4. **Permissions**: Inform users about required extension permissions

Note: Windows SmartScreen may warn users about the installer. This is expected for unsigned scripts. Consider code signing for production distribution.

## Version Updates

When releasing a new version:

1. Set the next version in a pull request: `npm run release:version -- patch`
2. Build new version: `npm run build:prod`
3. Create new package: `npm run package:standalone`
4. Distribute new `wa-plus-extension-standalone.zip`
5. Users can reinstall (will overwrite previous version)

## Support

For issues or questions:
- Check the extension's documentation
- Contact support team
- Review Chrome extension console for errors

---

**WA Plus Extension Distribution System**

✨ **Standalone packages require NO Node.js on user computers!**

Use `npm run package:standalone` for user-friendly distribution.
