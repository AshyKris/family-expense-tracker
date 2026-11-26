import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export default defineConfig(async ({mode}) => {
  const config = JSON.parse(await readFile('config/pages.json','utf8'));
  return {
  define: mode === 'pages' ? {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(config.projectUrl),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(config.publishableKey),
  } : {},
  base: './',
  plugins: [{
    name: 'version-offline-shell',
    async closeBundle() {
      const hash = createHash('sha256');
      for (const path of ['index.html','manifest.webmanifest','icon.svg','sw.js']) {
        hash.update(await readFile(join('dist',path)));
      }
      const worker = await readFile('dist/sw.js','utf8');
      await writeFile('dist/sw.js', worker.replace('__BUILD_ID__', hash.digest('hex').slice(0,20)));
    },
    apply: 'build',
  }],
  server: {
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.private/**'],
    },
  },
}; });
