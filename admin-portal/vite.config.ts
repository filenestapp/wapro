import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    proxy: {
      // Public auth API (send-code, password reset, Google). Regex so the SPA route /api-keys is
      // not proxied.
      '^/api/': {
        target: 'http://localhost:8080',
        changeOrigin: true,
        secure: false,
      },
      '/admin': {
        target: 'http://localhost:8080',
        changeOrigin: true,
        secure: false,
        bypass: (req) => {
          if (req.url === '/admin' && req.headers.accept?.includes('text/html')) {
            return '/index.html';
          }
          return undefined;
        },
      },
    },
  },
});
