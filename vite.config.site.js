import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  base: './',
  build: {
    outDir: 'site-dist',
    target: 'es2020',
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'site.html'),
      },
    },
  },
});
