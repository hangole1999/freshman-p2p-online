import { defineConfig } from 'vite';

const proxy = {
  '/api': { target: 'http://127.0.0.1:8787', ws: true },
  '/health': { target: 'http://127.0.0.1:8787' },
};

export default defineConfig({
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
  preview: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
  build: { target: 'es2022', sourcemap: false },
});
