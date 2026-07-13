// Мини-синтезатор эффектов: без файлов, ноль трафика.
let ctx: AudioContext | null = null;

export function initAudio(): void {
  try {
    if (!ctx) ctx = new AudioContext();
    void ctx.resume();
  } catch { /* браузер без WebAudio — играем молча */ }
}

function blip(freq: number, dur: number, type: OscillatorType, gain: number): void {
  if (!ctx || ctx.state !== 'running') return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, ctx.currentTime);
  o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.55), ctx.currentTime + dur);
  g.gain.setValueAtTime(gain, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
  o.connect(g).connect(ctx.destination);
  o.start();
  o.stop(ctx.currentTime + dur);
}

export const sfx = {
  hitWood: () => blip(150, 0.1, 'square', 0.22),
  hitStone: () => blip(320, 0.07, 'triangle', 0.2),
  swing: () => blip(90, 0.05, 'sawtooth', 0.06),
  jump: () => blip(260, 0.08, 'triangle', 0.12),
  fall: () => blip(70, 0.35, 'sawtooth', 0.16),
};
