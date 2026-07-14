// Скриншот страницы через CDP: node /tmp/cdp-shot.mjs <url> <outfile> [waitMs] [readyExpr]
import { WebSocket } from 'ws';
import { writeFileSync } from 'fs';
const [url, out, waitMs = '7000', readyExpr = 'window.__standReady'] = process.argv.slice(2);
const port = 9223;
const resp = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
const target = await resp.json();
const ws = new WebSocket(target.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
let id = 0;
const pend = new Map();
const call = (method, params = {}) => new Promise((res, rej) => {
  const mid = ++id;
  pend.set(mid, { res, rej });
  ws.send(JSON.stringify({ id: mid, method, params }));
});
ws.on('message', (d) => {
  const m = JSON.parse(d);
  if (m.id && pend.has(m.id)) { pend.get(m.id).res(m.result); pend.delete(m.id); }
});
await new Promise((r) => ws.on('open', r));
await call('Page.enable');
await new Promise((r) => setTimeout(r, Number(waitMs)));
const ready = await call('Runtime.evaluate', { expression: `String(${readyExpr})` });
console.log('ready:', ready?.result?.value); const info = await call('Runtime.evaluate',{expression:'String(window.__standInfo)'}); console.log('info:', info?.result?.value);
const shot = await call('Page.captureScreenshot', { format: 'png' });
writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log('saved', out);
try { await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`); } catch {}
process.exit(0);
