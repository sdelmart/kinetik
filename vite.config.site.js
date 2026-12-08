import { defineConfig } from 'vite';
import { resolve } from 'path';
import fs from 'fs';

// Renomme site.html -> index.html dans site/ pour un déploiement direct (Netlify, GitHub Pages, Vercel)
function renameToIndex() {
  return {
    name: 'rename-site-to-index',
    closeBundle() {
      const outDir = resolve(__dirname, 'site');
      const from = resolve(outDir, 'site.html');
      const to = resolve(outDir, 'index.html');
      if (fs.existsSync(from)) {
        fs.renameSync(from, to);
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [renameToIndex()],
  build: {
    outDir: 'site',
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'site.html'),
      },
    },
  },
});
