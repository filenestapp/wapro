import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { resolveAdminPortalUrl } from './scripts/endpoint-config.mjs'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
  plugins: [react()],
  build: {
    outDir: 'dist/panel',
    minify: mode === 'production' ? 'terser' : false,
    sourcemap: mode === 'development',
    rollupOptions: {
      input: {
        app: resolve(__dirname, 'src/main.tsx')
      },
      output: {
        entryFileNames: 'app.js',
        assetFileNames: (assetInfo) => {
          if (assetInfo.name === 'style.css') return 'main.css'
          return assetInfo.name
        },
        // Maximum obfuscation for production
        compact: mode === 'production',
        generatedCode: {
          constBindings: mode === 'production'
        }
      }
    },
    emptyOutDir: false,
    // Development specific settings
    ...(mode === 'development' && {
      target: 'esnext'
    }),
    // Production optimization - Terser for compression and basic mangling only
    ...(mode === 'production' && {
      target: 'es2015',
      terserOptions: {
        compress: {
          drop_console: false, // Keep console calls (debugLogger handles conditional logging)
          drop_debugger: true,
          pure_funcs: [], // Don't treat any functions as pure (let debugLogger work)
          passes: 2,
          dead_code: true,
          unused: true,
          if_return: true,
          join_vars: true,
          sequences: true
        },
        mangle: {
          toplevel: true,
          safari10: true
        },
        format: {
          comments: false,
          beautify: false
        }
      }
    })
  },
  define: {
    global: 'globalThis',
    'process.env.NODE_ENV': JSON.stringify(mode),
    '__WA_PLUS_ENV': JSON.stringify(mode),
    '__WA_PLUS_API_URL': JSON.stringify(env.VITE_WA_PLUS_API_URL),  
    '__WA_PLUS_S3_URL': JSON.stringify(env.S3_URL),
    'globalThis.__WA_PLUS_API_URL': JSON.stringify(env.VITE_WA_PLUS_API_URL),
    'globalThis.__WA_PLUS_S3_URL': JSON.stringify(env.S3_URL),
    'globalThis.__WA_PLUS_ADMIN_PORTAL_URL': JSON.stringify(resolveAdminPortalUrl(env, mode === 'development')),
    // Google OAuth web client ID for "Continue with Google" (chrome.identity); empty hides it.
    'globalThis.__WA_PLUS_GOOGLE_CLIENT_ID': JSON.stringify(String(env.VITE_GOOGLE_OAUTH_CLIENT_ID || '').trim())
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src')
    }
  }
}})
