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
  hurt: () => blip(110, 0.18, 'sawtooth', 0.3),
  hitmark: () => blip(520, 0.06, 'square', 0.14),
  death: () => { blip(90, 0.5, 'sawtooth', 0.3); blip(60, 0.7, 'triangle', 0.2); },
  loot: () => { blip(340, 0.07, 'triangle', 0.15); blip(500, 0.09, 'triangle', 0.12); },
  boom: () => { blip(50, 0.7, 'sawtooth', 0.5); blip(35, 1.0, 'triangle', 0.4); blip(120, 0.25, 'square', 0.3); },
  tick: () => blip(900, 0.05, 'square', 0.1),
  bang: () => { blip(180, 0.12, 'square', 0.4); blip(70, 0.2, 'sawtooth', 0.3); },
  step: (run: boolean) => blip(run ? 75 : 62, 0.045, 'triangle', run ? 0.09 : 0.06),
  howl: () => { blip(240, 1.1, 'sine', 0.07); setTimeout(() => blip(300, 0.8, 'sine', 0.05), 250); },
  bird: () => { blip(1400, 0.06, 'sine', 0.05); setTimeout(() => blip(1150, 0.08, 'sine', 0.04), 120); setTimeout(() => blip(1500, 0.05, 'sine', 0.04), 260); },
};
