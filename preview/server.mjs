// Мини-сервер витрины: раздаёт статику + принимает выбор в picks.json.
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const DIR = new URL('.', import.meta.url).pathname;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.glb': 'model/gltf-binary', '.json': 'application/json', '.css': 'text/css' };

createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'POST' && req.url === '/picks') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      try {
        await writeFile(join(DIR, 'picks.json'), body);
        console.log('\n=== ВЫБОР ПОЛУЧЕН ===\n' + body + '\n');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
      } catch (e) { res.writeHead(500); res.end('err'); }
    });
    return;
  }
  let path = req.url === '/' ? '/index.html' : decodeURIComponent(req.url.split('?')[0]);
  try {
    const data = await readFile(join(DIR, path));
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(8799, () => console.log('Витрина: http://localhost:8799/'));
