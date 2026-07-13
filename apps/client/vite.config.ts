import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/ws': { target: 'ws://localhost:8790', ws: true },
    },
  },
  build: { target: 'es2022', sourcemap: false },
});
