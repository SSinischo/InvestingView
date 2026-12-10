import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Amplify sets these for builds of an app with a backend (accounts and sync); both are safe in browser code.
  // Unset (npm start, Docker), the app uses this server's own accounts instead.
  define: {
    'import.meta.env.AMPLIFY_BACKEND_URL': JSON.stringify(process.env.AMPLIFY_BACKEND_URL ?? ''),
    'import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY': JSON.stringify(process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? ''),
  },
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
