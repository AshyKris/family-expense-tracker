import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir } from 'node:fs/promises';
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
      const html = await readFile('dist/index.html','utf8');
      const assets = Array.from(html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g), item => item[1]);
      if (!assets.length) throw Error('Missing application assets');
      const fonts=(await readdir(join('dist','assets'))).filter(p=>p.endsWith('.woff2')).sort().map(p=>'./assets/'+p);
      const resources = {};
      for (const url of ['./','./index.html','./icon.svg','./manifest.webmanifest',...assets,...fonts]) {
        const bytes = await readFile(join('dist',url === './' ? 'index.html' : url));
        resources[url] = 'sha256-' + createHash('sha256').update(bytes).digest('base64');
      }
      const worker = await readFile('dist/sw.js','utf8');
      await writeFile('dist/sw.js', worker.replace('__BUILD_ID__', hash.digest('hex').slice(0,20)).replace('/* bundle resources */ {}',JSON.stringify(resources)));
    },
    apply: 'build',
  }],
  server: {
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.private/**'],
    },
  },
}; });
