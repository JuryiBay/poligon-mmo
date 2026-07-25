// e2e-заплыв: гость → чит-набор → к воде → лодка → плыть 3с (KeyW) → скрины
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
const key = async (code, type) => call('Input.dispatchKeyEvent', { type, code, key: 'w', windowsVirtualKeyCode: 87 });
const shot = async (name) => {
  const s = await call('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`/tmp/${name}.png`, Buffer.from(s.data, 'base64'));
  console.log('saved', name);
};
await sleep(8000);
await evl(`document.getElementById('lnd-play')?.click()`); await sleep(400);
await evl(`document.getElementById('auth-guest')?.click()`); await sleep(1400);
await evl(`__dbg.join('шкипер')`); await sleep(3500);
console.log('joined:', await evl(`__dbg.joined()`));
await evl(`__dbg.forceNight(0)`);
await evl(`__dbg.giveAll('p7dev_9f3xQ')`); await sleep(600);
await evl(`localStorage.getItem('pmmo.view3')!=='1' && document.getElementById('btn-view').click()`);
// повернуться к морю (спавн — южный пляж, море на юге +z: yaw 0 смотрит... look(0,0) → -z; море в +z → yaw π)
await evl(`__dbg.look(Math.PI, -0.05)`);
// телепорт к воде читом + шаг к кромке
await evl(`__dbg.giveAll('p7dev_9f3xQ', 'water')`); await sleep(1200);
await key('KeyW', 'keyDown'); await sleep(1200); await key('KeyW', 'keyUp'); await sleep(400);
console.log('у воды: ', await evl(`JSON.stringify(__dbg.pos())`));
await evl(`__dbg.boatPlace()`); await sleep(700);
const entered = await evl(`String(__dbg.boatEnter())`); await sleep(900);
console.log('boatEnter:', entered, 'myBoat:', await evl(`String(__dbg.myBoat())`));
await shot('boat-docked');
// плывём вперёд 3.5с
await key('KeyW', 'keyDown'); await sleep(3500); await key('KeyW', 'keyUp');
console.log('myBoat after sail:', await evl(`String(__dbg.myBoat())`), 'pos:', await evl(`JSON.stringify(__dbg.pos())`));
await shot('boat-sailing');
console.log('trader:', await evl(`JSON.stringify(__dbg.traderPos())`));
try { await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`); } catch {}
process.exit(0);
