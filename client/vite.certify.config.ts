import { type Plugin, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// APG Certify's screens: served on 5181 while developing (APG Onboard's are on 5180), built into dist-certify.
const apiPort = Number(process.env.APG_CERTIFY_PORT ?? 4320);

/** Every page address opens certify.html (the app routes inside the page), like Onboard's index.html. */
function certifyPages(): Plugin {
  return {
    name: 'apg-certify-pages',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const pathname = (req.url ?? '/').split('?')[0];
        const isPage =
          req.method === 'GET' &&
          (req.headers.accept ?? '').includes('text/html') &&
          !pathname.startsWith('/api') &&
          !pathname.startsWith('/@') &&
          !pathname.includes('.');
        if (isPage) req.url = '/certify.html';
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), certifyPages()],
  appType: 'mpa',
  // Its own pre-bundle folder, so the two dev servers never rebuild the same one at once.
  cacheDir: 'node_modules/.vite-certify',
  server: {
    port: 5181,
    strictPort: true,
    host: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist-certify',
    emptyOutDir: true,
    rollupOptions: { input: 'certify.html' },
  },
});
