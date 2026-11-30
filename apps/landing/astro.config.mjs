import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';

// Static output only. No adapters, no server, no third-party integrations.
export default defineConfig({
  site: process.env.PUBLIC_SITE_URL || undefined,
  output: 'static',
  integrations: [preact()],
  build: { inlineStylesheets: 'always', assets: 'assets' },
  devToolbar: { enabled: false },
  vite: {
    build: { cssCodeSplit: false, chunkSizeWarningLimit: 700 },
  },
});
