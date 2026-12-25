# WA Plus Extension - CRX Package Guide

## What is a CRX File?

A CRX file is a signed Chrome extension package that can be installed by drag-and-drop into Chrome.

**Important:**
- CRX files require a private key (.pem) for digital signing
- The same key must be used for all updates to maintain the same extension ID
- First-time generation creates a new key pair
- **Never commit the .pem file to git or share it publicly!**

## Creating a CRX Package

### Quick Start

```bash
# Build and create CRX (generates or uses extension-key.pem)
npm run package:crx
```

This will:
1. Build the extension: `npm run build:prod`
2. Generate or load the signing key
3. Create `wa-plus-extension.crx`
4. Display the extension ID

### Using a Custom Key

```bash
# Use a specific key file
node scripts/create-crx.js my-custom-key.pem
```

## First Time Setup

### Initial Key Generation

When you run `npm run package:crx` for the first time:

1. A new RSA key pair is generated
2. Saved to `extension-key.pem` (or your custom path)
3. Extension ID is calculated from the public key
4. CRX file is created with this signature

**Output Example:**
```
✓ Key generated and saved to: extension-key.pem

⚠ IMPORTANT: Keep this key file safe!
The extension ID is derived from this key.
If you lose it, you cannot update the extension with the same ID.

Extension Information:
  Extension ID: aaaaaaaaaaaaaaabbbbbbbbbbbbbbbb
  Key file: extension-key.pem

✓ CRX package created successfully!

  CRX file: /path/to/wa-plus-extension.crx
  Extension ID: aaaaaaaaaaaaaaabbbbbbbbbbbbbbbb
```

## Security & Key Management

### ⚠️ CRITICAL SECURITY NOTES

**DO:**
- ✅ Add `*.pem` to `.gitignore`
- ✅ Back up the key file in a secure location
- ✅ Use the same key for all updates
- ✅ Keep the key file secret and secure

**DON'T:**
- ❌ Commit .pem files to git
- ❌ Share the key file publicly
- ❌ Lose the key file (you'll lose the extension ID)
- ❌ Use different keys for updates

### Git Configuration

Your `.gitignore` should include:

```gitignore
# Extension keys (NEVER commit these!)
*.pem
extension-key.pem
*-key.pem
```

## Installation Methods

### Method 1: Drag & Drop (Easiest) ⭐

1. Download `wa-plus-extension.crx`
2. Drag and drop it into Chrome
3. Chrome will install the extension
4. **No developer mode required!**

**Note:** Works on Chrome 67+. Older versions may require developer mode.

### Method 2: Chrome Extensions Page

1. Open `chrome://extensions/`
2. Enable "Developer mode"
3. Drag and drop the CRX file
4. Click "Add extension" when prompted

### Method 3: Command Line (Advanced)

**Windows:**
```powershell
# Copy CRX to extensions directory
Copy-Item wa-plus-extension.crx "$env:LOCALAPPDATA\Google\Chrome\User Data\Default\Extensions\"
```

**macOS/Linux:**
```bash
# Copy CRX to extensions directory
cp wa-plus-extension.crx ~/Library/Application\ Support/Google/Chrome/Default/Extensions/
```

## Distribution

### Internal Distribution

**Best for:**
- Company internal tools
- Team installations
- Testing environments

**Steps:**
1. Run `npm run package:crx`
2. Distribute `wa-plus-extension.crx` to users
3. Users drag and drop into Chrome
4. No additional setup required

### Public Distribution

**Warning:** CRX files from outside the Chrome Web Store may show security warnings.

**For public distribution, consider:**
1. **Chrome Web Store** (recommended)
   - Upload to Chrome Web Store
   - Users install directly from store
   - No security warnings
   - Automatic updates

2. **Standalone Package** (alternative)
   - Use `npm run package:standalone`
   - No signing required
   - Slightly more complex installation

## Updating Extensions

### Same Extension ID

To maintain the same extension ID for updates:

1. **Always use the same key file**
   ```bash
   # Use the same key that generated the original CRX
   npm run package:crx
   ```

2. **Version bumps**
   - Set the next version in a pull request: `npm run release:version -- patch`
   - Rebuild: `npm run package:crx`
   - Same key = same extension ID

3. **Distribute updated CRX**
   - Users install the new CRX
   - Chrome updates with same ID
   - Settings and data are preserved

### Lost Key Scenario

**If you lose the signing key:**

- ❌ Cannot maintain the same extension ID
- ✅ Generate a new key (new extension ID)
- ⚠️ Users will need to reinstall (as a new extension)
- 💡 Backup your key file to avoid this!

## Chrome Web Store Publishing

When publishing to Chrome Web Store:

1. **Use your existing key:**
   ```bash
   # Chrome Web Store will ask for your .pem file
   # Upload extension-key.pem when prompted
   ```

2. **Extension ID consistency:**
   - The same .pem file = same extension ID
   - Store listing will match your CRX file
   - Users can transition from CRX to Store version

3. **Zip vs CRX:**
   - Chrome Web Store accepts ZIP files
   - You can upload `dist/` directory as ZIP
   - Use the .pem file during upload process

## Troubleshooting

### Error: "CRX_REQUIRED_PROOF_MISSING"

**Cause:** CRX file is not properly signed or signature is invalid.

**Solutions:**
1. Ensure the key file exists and is valid
2. Regenerate the CRX: `npm run package:crx`
3. Check that the same key was used for original installation

### Error: "Invalid extension ID"

**Cause:** Different key used for update.

**Solutions:**
1. Use the original key file
2. Don't generate a new key for updates
3. Backup your key file!

### "Package is invalid" Warning

**Cause:** CRX from outside Chrome Web Store.

**Solutions:**
1. Enable Developer Mode in Chrome
2. Try drag-and-drop installation
3. Consider publishing to Chrome Web Store

### Extension Won't Install

**Checklist:**
- [ ] Chrome version 67+ installed
- [ ] CRX file is not corrupted (check file size)
- [ ] Valid signing key was used
- [ ] Developer mode is enabled (if required)
- [ ] Chrome is not in Incognito mode

## Technical Details

### CRX File Format

```
Header (16 bytes):
  - Magic number: "Cr24" (4 bytes)
  - Version: 3 (4 bytes, little endian)
  - Public key length (4 bytes)
  - Signature length (4 bytes)

Body:
  - Public key (variable)
  - Signature (variable, SHA256 with RSA)
  - ZIP data (extension files)
```

### Extension ID Calculation

```
1. Extract public key from .pem file
2. SHA256 hash of the public key
3. Convert to base64
4. Map characters [0-9a-z] to [a-p]
5. Take first 32 characters
```

**Result:** 32-character lowercase string using only letters a-p

### Signature Algorithm

- **Algorithm:** RSA with SHA256
- **Key size:** 2048 bits
- **Signature:** Signs public key + ZIP data

## Comparison: CRX vs Other Methods

| Method | Ease of Install | Signing Required | Chrome Web Store | Developer Mode |
|--------|----------------|------------------|------------------|----------------|
| **CRX** | ⭐⭐⭐⭐⭐ | Yes | Optional | No |
| **Standalone** | ⭐⭐⭐ | No | Not compatible | Yes |
| **Chrome Web Store** | ⭐⭐⭐⭐⭐ | Yes | Yes | No |
| **Manual Load** | ⭐⭐ | No | No | Yes |

## Best Practices

### For Development
- Use `npm run install:extension` for quick updates
- Keep the key file in the project directory
- Test with CRX before distribution

### For Internal Distribution
- Use CRX for easy drag-and-drop installation
- Distribute key file securely (if needed)
- Document extension ID for users

### For Public Distribution
- Publish to Chrome Web Store (recommended)
- Use CRX for beta testing
- Maintain consistent signing key

### Key File Management
- **Primary:** Store in project directory (gitignored)
- **Backup:** Encrypted backup in secure location
- **Team:** Share securely via encrypted channel
- **Never:** Commit to git or public repos

## Quick Reference

```bash
# Build and create CRX
npm run package:crx

# Use custom key
node scripts/create-crx.js my-key.pem

# View extension info (from .pem)
# The script displays extension ID automatically

# Distribute
# Share wa-plus-extension.crx with users

# Install
# Drag and drop wa-plus-extension.crx into Chrome
```

---

**WA Plus Extension CRX System**

Signed, drag-and-drop installation with consistent extension IDs.
