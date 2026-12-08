import { defineConfig } from 'vite';
import { resolve } from 'path';
import fs from 'fs';

// Finalise site/ pour déploiement direct : index.html + fichiers SEO (robots, sitemap, manifest, og-image, favicon)
function finalizeSiteOutput() {
  return {
    name: 'finalize-kinetik-site',
    closeBundle() {
      const outDir = resolve(__dirname, 'site');
      const from = resolve(outDir, 'site.html');
      const to = resolve(outDir, 'index.html');
      if (fs.existsSync(from)) {
        fs.renameSync(from, to);
      }

      const publicDir = resolve(__dirname, 'src/site/public');
      if (fs.existsSync(publicDir)) {
        for (const file of fs.readdirSync(publicDir)) {
          fs.copyFileSync(resolve(publicDir, file), resolve(outDir, file));
        }
      }

      const ogSrc = resolve(__dirname, 'docs/screenshots/home.png');
      if (fs.existsSync(ogSrc)) {
        fs.copyFileSync(ogSrc, resolve(outDir, 'og-image.png'));
      }
      const icoSrc = resolve(__dirname, 'src-tauri/icons/icon.png');
      if (fs.existsSync(icoSrc)) {
        fs.copyFileSync(icoSrc, resolve(outDir, 'favicon.png'));
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [finalizeSiteOutput()],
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
