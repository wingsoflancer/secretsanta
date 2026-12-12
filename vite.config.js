import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: {
    port: 5225,
    proxy: { '/api': `http://localhost:${process.env.PORT || 4646}` },
  },
});
