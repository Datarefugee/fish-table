import { defineConfig } from 'vite';

export default defineConfig({
  // Listen on the LAN so the game can be opened from a phone.
  server: { host: true },
  build: { chunkSizeWarningLimit: 2000 },
});
