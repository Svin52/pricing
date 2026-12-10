import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: process.env.GITHUB_PAGES ? '/pricing/' : '/',
  plugins: [react(), tailwindcss()],
  // прогоны из app/runs/*.json попадают в сборку отдельными файлами и бывают большими
  build: { chunkSizeWarningLimit: 4000 },
});
