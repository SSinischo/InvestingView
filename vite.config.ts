import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: Number(process.env.VITE_PORT ?? 5173),
    host: true,
    proxy: {
      // API_PORT lets a second dev instance run next to one already on 3001.
      '/api': `http://localhost:${process.env.API_PORT ?? 3001}`,
      '/ws': { target: `ws://localhost:${process.env.API_PORT ?? 3001}`, ws: true },
    },
  },
  build: {
    chunkSizeWarningLimit: 2000,
  },
  test: {
    environment: 'node',
  },
});
