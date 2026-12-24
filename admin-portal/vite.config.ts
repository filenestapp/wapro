import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // The page sends its requests to its own origin, see public/runtime-config.js. In development they go on to this server.
  const target = loadEnv(mode, '.').VITE_API_URL || 'http://localhost:8080';
  return {
    plugins: [react()],
    server: {
      port: 5175,
      proxy: {
        // Public auth API (send-code, password reset, Google). Regex so the SPA route /api-keys is
        // not proxied.
        '^/api/': {
          target,
          changeOrigin: true,
          secure: false,
        },
        '/admin': {
          target,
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
  };
});
