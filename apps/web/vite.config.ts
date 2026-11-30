import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The API to develop against: `yomorai serve` listens on 4319 by default.
const apiPort = process.env.YOMORAI_API_PORT ?? '4319';
const api = 'http://127.0.0.1:' + apiPort;

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, target: 'es2022' },
  server: {
    port: Number(process.env.PORT ?? 5173),
    proxy: { '/api': { target: api, changeOrigin: false }, '/auth': { target: api, changeOrigin: false } },
  },
});
