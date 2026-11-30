import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    // Product and pricing illustrations stay as separate requests so that
    // image bytes are measurable.
    assetsInlineLimit: 0,
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:4173',
      '/build-id': 'http://127.0.0.1:4173',
      '/__captcha': 'http://127.0.0.1:4173',
    },
  },
});
