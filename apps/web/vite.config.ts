import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
  server: {
    port: 5173,
    strictPort: true,
    // The browser sees one origin in every environment: the edge forwards /api/* to the API
    // (ADR-009). In development the edge is this server, and the API runs on port 3001.
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
});
