import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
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
