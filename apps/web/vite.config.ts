import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// One .env at the repository root serves both the API and the web app (only VITE_* reaches the browser).
const envDir = fileURLToPath(new URL('../..', import.meta.url));

// In development the API is proxied so the browser talks to one origin.
// In production set VITE_API_URL to the deployed API origin (or serve both from one origin).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, 'VITE_');
  return {
    envDir,
    plugins: [react()],
    server: {
      port: 5173,
      proxy: { '/api': { target: process.env.VITE_DEV_API_TARGET ?? env.VITE_DEV_API_TARGET ?? 'http://127.0.0.1:8787', changeOrigin: true } },
    },
    preview: { port: 4173 },
    build: {
      target: 'es2022',
      sourcemap: true,
      chunkSizeWarningLimit: 1800,
      rollupOptions: { output: { manualChunks: (id: string) => (id.includes('node_modules/phaser') ? 'phaser' : undefined) } },
    },
  };
});
