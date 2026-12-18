// Build configuration for content and background scripts
import * as esbuild from 'esbuild';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { readFileSync, writeFileSync } from 'fs';
import { loadBuildEnv, resolveEndpoints } from './scripts/endpoint-config.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const buildScripts = async (isDev = false) => {
  const mode = isDev ? 'development' : 'production';
  const buildEnv = loadBuildEnv(mode, __dirname);
  const { apiUrl, s3Url } = resolveEndpoints(buildEnv, isDev);
  // Public Google OAuth web client ID (not a secret); the service worker uses its own copy.
  const googleClientId = String(buildEnv.VITE_GOOGLE_OAUTH_CLIENT_ID || '').trim();

  const commonOptions = {
    target: 'es2020',
    format: 'iife',
    bundle: true,
    sourcemap: isDev,
    minify: !isDev,
    treeShaking: !isDev,
    keepNames: false,
    define: {
      global: 'globalThis',
      'process.env.NODE_ENV': JSON.stringify(mode),
      '__WA_PLUS_ENV': JSON.stringify(mode),
      '__WA_PLUS_API_URL': JSON.stringify(apiUrl),
      '__WA_PLUS_S3_URL': JSON.stringify(s3Url),
      'globalThis.__WA_PLUS_API_URL': JSON.stringify(apiUrl),
      'globalThis.__WA_PLUS_S3_URL': JSON.stringify(s3Url),
      'globalThis.__WA_PLUS_GOOGLE_CLIENT_ID': JSON.stringify(googleClientId),
    },
    charset: 'ascii',
    // Simple minification only
    drop: [], // Keep console.log
    legalComments: 'none',
  };

  // Build content script
  await esbuild.build({
    ...commonOptions,
    entryPoints: [resolve(__dirname, 'content/content.ts')],
    outfile: resolve(__dirname, 'dist/content/content.js'),
    globalName: 'WAPlus',
  });

  // Build WhatsApp inject script
  await esbuild.build({
    ...commonOptions,
    entryPoints: [resolve(__dirname, 'content/wa-inject.ts')],
    outfile: resolve(__dirname, 'dist/content/wa-inject.js'),
    globalName: 'WAPlusInject',
  });

  // Build background service worker
  await esbuild.build({
    ...commonOptions,
    entryPoints: [resolve(__dirname, 'background/service-worker.ts')],
    outfile: resolve(__dirname, 'dist/background/service-worker.js'),
    format: 'esm', // Service Workers use ESM
  });

  // Post-build processing: only escape non-ASCII
  const processFile = async (filePath) => {
    if (isDev) return;
    try {
      let code = readFileSync(filePath, 'utf8');

      // Remove duplicate "use strict"
      code = code.replace(/"use strict";\s*"use strict";/g, '"use strict";');

      // Escape non-ASCII characters
      code = code.replace(/[^\x00-\x7F]/g, (char) => {
        const codePoint = char.codePointAt(0);
        if (codePoint <= 0xFFFF) {
          return `\\u${codePoint.toString(16).padStart(4, '0')}`;
        } else {
          return `\\u{${codePoint.toString(16)}}`;
        }
      });

      writeFileSync(filePath, code, { encoding: 'utf8' });
      console.log(`Processed: ${filePath}`);
    } catch (err) {
      console.warn(`Failed to process ${filePath}:`, err?.message || err);
    }
  };

  if (!isDev) {
    await processFile(resolve(__dirname, 'dist/content/content.js'));
    await processFile(resolve(__dirname, 'dist/content/wa-inject.js'));
  }

  console.log(`Built scripts in ${isDev ? 'development' : 'production'} mode`);
};

// Run directly if called from command line
if (import.meta.url === `file://${process.argv[1]}`) {
  const isDev = process.argv.includes('--dev');
  buildScripts(isDev).catch(console.error);
}
