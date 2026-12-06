import { portablePlugin } from './portable-build.js';
import { journalPlugin } from './journal-server.js';
import { defineConfig } from 'vite';
import { rename, writeFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { readStyle } from './style-data.js';
import { readPublishedLayout } from './layout-data.js';

export default defineConfig({
  server: { watch: { ignored:['**/public/travel-journal/**'] } },
  plugins: [portablePlugin(),journalPlugin(),{
    name: 'save-home-layout',
    configureServer(server) {
      function register(filename, validate) {
        const target = resolve(server.config.root, filename + '.json');
        server.middlewares.use('/api/' + filename, async (req, res) => {
          const respond = (status, message) => { res.statusCode = status; res.end(message); };
          if (req.method !== 'POST') return respond(405, '请使用保存按钮');
          const localHosts = ['localhost', '127.0.0.1', '[::1]'];
          let origin;
          try { origin = new URL(req.headers.origin); } catch { return respond(403); }
          if (!localHosts.includes(origin.hostname) || origin.host !== req.headers.host ||
              req.headers['content-type'] !== 'application/json') return respond(403);
          let data;
          try {
            const chunks = [];
            let length = 0;
            for await (const chunk of req) {
              length += chunk.length;
              if (length > 128 * 1024) return respond(413, '文件过大');
              chunks.push(chunk);
            }
            data = validate(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch { return respond(400, '参数不完整或超出范围'); }

          // Rename on the same volume so a reload always sees a complete snapshot.
          const temp = target + '.' + randomUUID() + '.tmp';
          try {
            await writeFile(temp, JSON.stringify(data, null, 2) + '\n');
            await rename(temp, target);
            respond(204);
          } catch {
            await rm(temp, { force:true }).catch(() => {});
            respond(500, '写入项目失败，请重试');
          }
        });
      }
      register('home-layout', readPublishedLayout);
      register('globe-style', readStyle);
    },
  }],
});
