import { WebSocket } from 'ws';
const port = 9223;
const t = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent('http://localhost:5240/')}`, { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl, { maxPayload: 64*1024*1024 });
let id=0; const pend=new Map();
const call=(m,p={})=>new Promise((res)=>{const i=++id;pend.set(i,res);ws.send(JSON.stringify({id:i,method:m,params:p}))});
ws.on('message',(d)=>{const m=JSON.parse(d);if(m.id&&pend.has(m.id)){pend.get(m.id)(m.result);pend.delete(m.id)}});
await new Promise((r)=>ws.on('open',r));
await call('Runtime.enable');
const evl=async(x)=>(await call('Runtime.evaluate',{expression:x}))?.result?.value;
const sleep=(ms)=>new Promise((r)=>setTimeout(r,ms));
await sleep(4500);
console.log('btn-view exists:', await evl(`!!document.getElementById('btn-view')`));
await evl(`document.getElementById('btn-view')?.click()`);
await sleep(300);
console.log('view3 ls:', await evl(`localStorage.getItem('pmmo.view3')`));
try { await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`); } catch {}
process.exit(0);
