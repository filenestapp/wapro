import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src')
    }
  },
  define: {
    global: 'globalThis',
    '__WA_PLUS_ENV': JSON.stringify('test'),
    '__WA_PLUS_API_URL': JSON.stringify('http://localhost:8080'),
    '__WA_PLUS_S3_URL': JSON.stringify(''),
    'globalThis.__WA_PLUS_GOOGLE_CLIENT_ID': JSON.stringify(''),
    'process.env.NODE_ENV': JSON.stringify('test'),
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx,js,jsx}'],
    globals: true,
  },
})
