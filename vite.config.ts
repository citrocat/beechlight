import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { validOutline } from './src/outline-data.ts';

function outlineWriter(): Plugin {
  return {
    name: 'local-bird-outline',
    configureServer(server) {
      const path = resolve(server.config.root, 'public/bird-outline.json');
      server.middlewares.use('/api/outline', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: 'Use the editor on this server.' }));
          return;
        }
        if (req.method === 'GET') {
          res.end(await readFile(path, 'utf8'));
          return;
        }
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Use GET or POST.' }));
          return;
        }
        try {
          let body = '';
          for await (const chunk of req) {
            body += chunk;
            if (body.length > 32_768) throw new Error('Outline exceeds 32 KB.');
          }
          const outline: unknown = JSON.parse(body);
          if (!validOutline(outline)) throw new Error('Invalid points or markers.');
          const temporary = `${path}.${crypto.randomUUID()}.tmp`;
          await writeFile(temporary, `${JSON.stringify(outline, null, 2)}\n`);
          await rename(temporary, path);
          res.end(JSON.stringify({ saved: true }));
        } catch (error) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: String(error) }));
        }
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [outlineWriter()],
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: { forest: 'index.html', outline: 'outline.html', notes: 'notes.html' },
    },
  },
});
