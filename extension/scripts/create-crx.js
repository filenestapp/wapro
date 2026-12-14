#!/usr/bin/env node

/**
 * WA Plus Extension - CRX Package Creator
 *
 * Creates a signed .crx file for drag-and-drop installation
 *
 * IMPORTANT: CRX files require:
 * 1. A private key (.pem file) for signing
 * 2. First time: generates a new key
 * 3. Subsequent builds: reuses the key for consistent extension ID
 *
 * Usage:
 *   node scripts/create-crx.js [key-file.pem]
 *
 * Example:
 *   node scripts/create-crx.js              # Generates or uses extension-key.pem
 *   node scripts/create-crx.js my-key.pem    # Uses specific key file
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import crypto from 'crypto';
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
  red: '\x1b[31m',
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

// Generate RSA key pair
function generateKeyPair() {
  info('Generating new RSA key pair...');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: {
      type: 'spki',
      format: 'pem'
    },
    privateKeyEncoding: {
      type: 'pkcs8',
      format: 'pem'
    }
  });

  return { publicKey, privateKey };
}

// Calculate extension ID from public key
function calculateExtensionId(publicKey) {
  // Extract public key from PEM format
  const pemContents = publicKey
    .replace('-----BEGIN PUBLIC KEY-----', '')
    .replace('-----END PUBLIC KEY-----', '')
    .replace(/\n/g, '');

  const pubKeyBuffer = Buffer.from(pemContents, 'base64');

  // SHA256 hash
  const hash = crypto.createHash('sha256').update(pubKeyBuffer).digest();

  // Convert to base64 and map to a-p characters
  let id = hash
    .toString('base64')
    .replace(/\+/g, 'a')
    .replace(/\//g, 'a')
    .replace(/=/g, 'a')
    .substring(0, 32)
    .toLowerCase();

  // Ensure only characters a-p (Chrome's extension ID format)
  id = id.split('').map(c => {
    const code = c.charCodeAt(0);
    if (code >= 97 && code <= 112) return c; // a-p
    if (code >= 48 && code <= 57) return String.fromCharCode(97 + (code - 48) % 16); // 0-9 -> a-p
    if (code >= 113 && code <= 122) return String.fromCharCode(97 + (code - 113) % 16); // q-z -> a-p
    return 'a';
  }).join('');

  return id;
}

// Create CRX file
function createCrx(zipPath, keyPath, outputPath) {
  info('Creating CRX file...');

  // Read private key
  const privateKeyPem = fs.readFileSync(keyPath, 'utf8');

  // Get public key in DER format (binary)
  const publicKeyObject = crypto.createPublicKey(privateKeyPem);
  const publicKeyDer = publicKeyObject.export({
    type: 'spki',
    format: 'der'
  });

  // Read zip file
  const zipData = fs.readFileSync(zipPath);

  // Create signature over public key + zip data
  const sign = crypto.createSign('SHA256');
  sign.update(publicKeyDer);
  sign.update(zipData);
  const signature = sign.sign(privateKeyPem);

  // CRX format (version 3):
  // - Magic number: "Cr24" (4 bytes)
  // - Version: 3 (4 bytes, little endian)
  // - Public key length (4 bytes, little endian)
  // - Signature length (4 bytes, little endian)
  // - Public key (DER format)
  // - Signature
  // - ZIP data

  const publicKeyLength = publicKeyDer.length;
  const signatureLength = signature.length;

  // Debug info
  console.log('  Public key length:', publicKeyLength);
  console.log('  Signature length:', signatureLength);
  console.log('  ZIP data length:', zipData.length);

  // Create header (16 bytes total)
  const header = Buffer.alloc(16);
  header.write('Cr24', 0, 'ascii');           // Magic number (bytes 0-3)
  header.writeUInt32LE(3, 4);                 // Version (bytes 4-7)
  header.writeUInt32LE(publicKeyLength, 8);   // Public key length (bytes 8-11)
  header.writeUInt32LE(signatureLength, 12);  // Signature length (bytes 12-15)

  // Combine all parts
  const crxData = Buffer.concat([
    header,
    publicKeyDer,
    signature,
    zipData
  ]);

  // Verify header
  console.log('\n  CRX Header (hex):', header.subarray(0, 16).toString('hex'));
  console.log('  Magic:', header.toString('ascii', 0, 4));
  console.log('  Version:', header.readUInt32LE(4));
  console.log('  Total CRX size:', crxData.length, 'bytes\n');

  fs.writeFileSync(outputPath, crxData);
  success(`CRX file created: ${outputPath}`);
}

async function createCRXPackage() {
  log('\n' + '='.repeat(60), 'bright');
  log('WA Plus Extension - CRX Package Creator', 'bright');
  log('='.repeat(60) + '\n', 'bright');

  const distDir = path.join(__dirname, '..', 'dist');
  const keyPath = process.argv[2] || path.join(__dirname, '..', 'extension-key.pem');
  const zipPath = path.join(__dirname, '..', 'wa-plus-extension-temp.zip');
  const crxPath = path.join(__dirname, '..', 'wa-plus-extension.crx');

  // Check if dist directory exists
  if (!fs.existsSync(distDir)) {
    error('dist/ directory not found!');
    info('Please run: npm run build:prod');
    process.exit(1);
  }

  // Generate or load key
  let publicKey, privateKey;
  if (fs.existsSync(keyPath)) {
    info(`Using existing key: ${keyPath}`);
    const keyContent = fs.readFileSync(keyPath, 'utf8');
    const keyObject = crypto.createPrivateKey(keyContent);
    privateKey = keyContent;
    publicKey = crypto.createPublicKey(keyObject).export({
      type: 'spki',
      format: 'pem'
    });
    success('Key loaded\n');
  } else {
    info('No key found, generating new key pair...');
    const keyPair = generateKeyPair();
    publicKey = keyPair.publicKey;
    privateKey = keyPair.privateKey;

    // Save private key
    fs.writeFileSync(keyPath, privateKey);
    success(`Key generated and saved to: ${keyPath}\n`);

    warn('IMPORTANT: Keep this key file safe!');
    warn('The extension ID is derived from this key.');
    warn('If you lose it, you cannot update the extension with the same ID.\n');
  }

  // Calculate and display extension ID
  const extensionId = calculateExtensionId(publicKey);
  info('Extension Information:');
  log(`  Extension ID: ${extensionId}`, 'bright');
  log(`  Key file: ${keyPath}`, 'dim');
  log('', 'dim');

  // Create temporary zip file
  info('Creating temporary ZIP file...');

  const platform = process.platform;
  try {
    // Remove old files
    if (fs.existsSync(zipPath)) {
      fs.unlinkSync(zipPath);
    }
    if (fs.existsSync(crxPath)) {
      fs.unlinkSync(crxPath);
    }

    // Create zip from dist directory
    if (platform === 'win32') {
      execSync(
        `powershell -Command "Compress-Archive -Path '${distDir}\\*' -DestinationPath '${zipPath}' -Force"`,
        { stdio: 'inherit' }
      );
    } else {
      execSync(
        `cd "${distDir}" && zip -r "${zipPath}" .`,
        { stdio: 'inherit' }
      );
    }
    success('ZIP file created\n');
  } catch (err) {
    error(`Failed to create ZIP: ${err.message}`);
    info('Make sure zip/PowerShell is available');
    process.exit(1);
  }

  // Create CRX file
  try {
    createCrx(zipPath, keyPath, crxPath);
  } catch (err) {
    error(`Failed to create CRX: ${err.message}`);
    process.exit(1);
  }

  // Clean up temporary zip
  fs.unlinkSync(zipPath);
  success('Temporary files cleaned up\n');

  // Success message
  log('\n' + '='.repeat(60), 'bright');
  success('CRX package created successfully!');
  log('='.repeat(60) + '\n', 'bright');

  info('Package Information:');
  log(`  CRX file: ${crxPath}`, 'green');
  log(`  Extension ID: ${extensionId}`, 'cyan');
  log(`  Key file: ${keyPath}`, 'dim');

  info('\nInstallation:');
  log('  1. Drag and drop wa-plus-extension.crx into Chrome', 'dim');
  log('  2. Chrome will install the extension', 'dim');
  log('  3. Extension will be ready to use', 'dim');

  info('\nDistribution:');
  log('  • Distribute wa-plus-extension.crx to users', 'dim');
  log('  • Users can drag and drop to install', 'dim');
  log('  • No developer mode required!', 'dim');

  warn('\n⚠ Important Notes:');
  warn('  • Keep extension-key.pem safe and secure');
  warn('  • This key determines the extension ID');
  warn('  • Losing the key means losing the extension ID');
  warn('  • For updates, always use the same key file');
  warn('  • Do NOT commit extension-key.pem to git!');

  info('\nGit Configuration:');
  log('  Add to .gitignore:', 'yellow');
  log('    extension-key.pem', 'yellow');
  log('    *.pem', 'yellow');

  info('\nFor Chrome Web Store:');
  log('  Use the same .pem file when uploading to Chrome Web Store', 'dim');
  log('  This ensures the extension ID remains consistent', 'dim');

  console.log('');
}

// Run CRX creation
createCRXPackage().catch(err => {
  error(`Error: ${err.message}`);
  console.error(err);
  process.exit(1);
});
