// вход гостём → 3-е лицо → взгляд на север → скрин
import { WebSocket } from 'ws';
import { writeFileSync } from 'fs';
const port = 9223;
const t = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(process.argv[2])}`, { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
let id = 0; const pend = new Map();
const call = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
ws.on('message', (d) => { const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
await new Promise((r) => ws.on('open', r));
await call('Page.enable');
const evl = async (x) => (await call('Runtime.evaluate', { expression: x }))?.result?.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(9000);
await evl(`document.getElementById('lnd-play')?.click()`); await sleep(400);
await evl(`document.getElementById('auth-guest')?.click()`); await sleep(1200);
await evl(`__dbg.join('обзорщик')`); await sleep(3500);
console.log('joined:', await evl(`__dbg.joined()`));
await evl(`__dbg.forceNight(${process.argv[4] ?? 0})`);
await evl(`localStorage.getItem('pmmo.view3')!=='1' && document.getElementById('btn-view').click()`); // 3-е лицо
for (let i = 0; i < 4; i++) {
  await evl(`__dbg.look(${(i * Math.PI / 2).toFixed(3)}, -0.1)`);
  await sleep(1200);
  const shot = await call('Page.captureScreenshot', { format: 'png' });
  writeFileSync(process.argv[3].replace('.png', `-${i}.png`), Buffer.from(shot.data, 'base64'));
}
console.log('saved 4x', process.argv[3]);
try { await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`); } catch {}
process.exit(0);
