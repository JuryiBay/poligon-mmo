// Мобильный прогон 390×844: лендинг → гость → игра → скрины (портрет-гейт, HUD, 3-е лицо)
import { WebSocket } from 'ws';
import { writeFileSync } from 'fs';
const port = 9223;
const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
let id = 0; const pend = new Map();
const call = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
ws.on('message', (d) => { const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
await new Promise((r) => ws.on('open', r));
await call('Page.enable');
const evl = async (x) => (await call('Runtime.evaluate', { expression: x }))?.result?.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => {
  const s = await call('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`/tmp/mob-${name}.png`, Buffer.from(s.data, 'base64'));
};
// ЛАНДШАФТ телефона (игра требует горизонталь): 844×390 touch
await call('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await call('Page.navigate', { url: process.argv[2] });
await sleep(8000);
await shot('landing');
await evl(`document.getElementById('lnd-play')?.click()`);
await sleep(500);
await evl(`document.getElementById('auth-guest')?.click()`);
await sleep(1500);
await evl(`window.__dbg && __dbg.join('мобила')`);
await sleep(4000);
await evl(`__dbg.forceNight(0)`);
console.log('joined:', await evl(`__dbg.joined()`));
await shot('game');
// 3-е лицо кнопкой
await evl(`localStorage.getItem('pmmo.view3')!=='1' && document.getElementById('btn-view')?.click()`);
await sleep(800);
await shot('third');
// проверка перекрытий: краевые кнопки в экране?
console.log('btn-view rect:', await evl(`JSON.stringify(document.getElementById('btn-view')?.getBoundingClientRect())`));
console.log('hotbar rect:', await evl(`JSON.stringify(document.getElementById('hotbar')?.getBoundingClientRect())`));
// крафт-панель
await evl(`document.getElementById('btn-craft')?.click()`);
await sleep(600);
await shot('craft');
try { await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`); } catch {}
process.exit(0);
