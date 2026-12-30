import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [{
    name: 'legal-footer',
    // One copy of the wording for every page that has it.
    transformIndexHtml: (html) => html.replace('<!-- footer -->', () => readFileSync('src/footer.html', 'utf8').trim()),
  }],
  server: {
    // Listen on the LAN so the game can be opened from a phone.
    host: true,
    proxy: { '/api': `http://127.0.0.1:${process.env.PORT ?? 3000}` },
  },
  build: { chunkSizeWarningLimit: 2000, rollupOptions: { input: ['index.html', 'admin.html', 'terms.html'] } },
});
