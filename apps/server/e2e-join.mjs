// e2e: два клиента входят гостями, проверяем что видят друг друга (remotes=1)
import { WebSocket } from 'ws';
const port = 9223;
let browserWs = null;
async function getBrowserWs() {
  if (browserWs) return browserWs;
  const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(v.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
  let id = 0; const pend = new Map();
  ws.call = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
  await new Promise((r) => ws.on('open', r));
  browserWs = ws;
  return ws;
}
async function tab(url, isolated = false) {
  let t;
  if (isolated) {
    const b = await getBrowserWs();
    const ctx = await b.call('Target.createBrowserContext', {});
    const tgt = await b.call('Target.createTarget', { url, browserContextId: ctx.browserContextId });
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    t = list.find((x) => x.id === tgt.targetId);
  } else {
    t = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
  }
  const ws = new WebSocket(t.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
  let id = 0; const pend = new Map();
  const call = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
  await new Promise((r) => ws.on('open', r));
  await call('Page.enable'); await call('Runtime.enable');
  const evl = async (expr) => (await call('Runtime.evaluate', { expression: expr, awaitPromise: false }))?.result?.value;
  return { call, evl };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const base = process.argv[2];
const t1 = await tab(base); const t2 = await tab(base, true);
await sleep(5000);
for (const [i, t] of [[1, t1], [2, t2]]) {
  await t.evl(`document.getElementById('lnd-play')?.click()`);
  await sleep(400);
  await t.evl(`document.getElementById('auth-guest')?.click()`);
  await sleep(1200);
  await t.evl(`window.__dbg && __dbg.join('бот${i}')`);
}
await sleep(4000);
for (const [i, t] of [[1, t1], [2, t2]]) {
  const joined = await t.evl(`__dbg.joined()`);
  const remotes = await t.evl(`JSON.stringify(__dbg.remotes())`);
  const hero = await t.evl(`JSON.stringify(__dbg.soldier())`);
  console.log(`таб${i}: joined=${joined} remotes=${remotes} hero=${hero}`);
}
// скрин первого таба
const shot = await t1.call('Page.captureScreenshot', { format: 'png' });
const { writeFileSync } = await import('fs');
writeFileSync('/tmp/game-ingame.png', Buffer.from(shot.data, 'base64'));
console.log('скрин сохранён');
process.exit(0);
