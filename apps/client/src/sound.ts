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
  plane: () => {
    if (!ctx || ctx.state !== 'running') return;
    // низкий гул с проходом: два расстроенных пилообразных + медленная огибающая
    for (const f of [55, 57.5]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f, ctx.currentTime);
      o.frequency.linearRampToValueAtTime(f * 0.82, ctx.currentTime + 4.5);
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.09, ctx.currentTime + 1.4);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 4.5);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 4.6);
    }
  },
  bird: () => { blip(1400, 0.06, 'sine', 0.05); setTimeout(() => blip(1150, 0.08, 'sine', 0.04), 120); setTimeout(() => blip(1500, 0.05, 'sine', 0.04), 260); },
};

// ── эмбиент тайги: река / ветер / сверчки. Дешёвые шумовые лупы, громкость по месту. ──
let noiseBuf: AudioBuffer | null = null;
function noise(): AudioBuffer | null {
  if (!ctx) return null;
  if (noiseBuf) return noiseBuf;
  const len = ctx.sampleRate * 2;
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

interface AmbChannel { gain: GainNode; }
let river: AmbChannel | null = null;
let wind: AmbChannel | null = null;
let windLfoPhase = 0;
let nextCricketAt = 0;

function mkNoiseChannel(freq: number, q: number, type: BiquadFilterType): AmbChannel | null {
  if (!ctx || !noise()) return null;
  const src = ctx.createBufferSource();
  src.buffer = noise();
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.value = 0;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start();
  return { gain: g };
}

export const ambient = {
  /** Раз в ~0.25с из кадра: положение, ночь 0..1, в снегах ли, дистанция до реки (м). */
  update(nightK: number, inSnow: boolean, riverDist: number, dtMs: number): void {
    if (!ctx || ctx.state !== 'running') return;
    if (!river) river = mkNoiseChannel(700, 0.6, 'bandpass');
    if (!wind) wind = mkNoiseChannel(260, 0.4, 'lowpass');
    const t = ctx.currentTime;
    if (river) {
      const target = Math.max(0, 1 - riverDist / 42) * 0.11;
      river.gain.gain.setTargetAtTime(target, t, 0.4);
    }
    if (wind) {
      windLfoPhase += dtMs / 1000;
      const gust = 0.55 + Math.sin(windLfoPhase * 0.5) * 0.25 + Math.sin(windLfoPhase * 1.7) * 0.2;
      const base = inSnow ? 0.13 : 0.035;
      wind.gain.gain.setTargetAtTime(base * gust, t, 0.6);
    }
    // сверчки: тёплой ночью вне снегов
    if (nightK > 0.55 && !inSnow && performance.now() > nextCricketAt) {
      nextCricketAt = performance.now() + 240 + Math.random() * 700;
      const f = 4100 + Math.random() * 600;
      blip(f, 0.025, 'sine', 0.012);
      setTimeout(() => blip(f * 0.98, 0.02, 'sine', 0.009), 55);
    }
  },
};

/** Хруст снега: короткий шумовой всплеск (для шагов по снегу). */
export function crunch(run: boolean): void {
  if (!ctx || ctx.state !== 'running' || !noise()) return;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 900;
  const g = ctx.createGain();
  g.gain.setValueAtTime(run ? 0.14 : 0.09, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.07);
  src.connect(f).connect(g).connect(ctx.destination);
  src.start();
  src.stop(ctx.currentTime + 0.08);
}
