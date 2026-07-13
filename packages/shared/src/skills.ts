// Прокачка: опыт, уровни, древо навыков (пассивные + активные).
export type SkillId = 'tough' | 'armor' | 'harvester' | 'warm' | 'fed' | 'berserk' | 'heal';

export interface SkillDef {
  id: SkillId;
  name: string;
  desc: string;
  max: number;
  active: boolean;
  icon: string;
}

export const SKILLS: SkillDef[] = [
  { id: 'tough', name: 'Крепкий', desc: '+15 к макс. здоровью за ранг', max: 5, active: false, icon: '❤️' },
  { id: 'armor', name: 'Броня', desc: '−5% входящего урона за ранг', max: 5, active: false, icon: '🛡️' },
  { id: 'harvester', name: 'Добытчик', desc: '+15% добычи ресурсов за ранг', max: 4, active: false, icon: '⛏️' },
  { id: 'warm', name: 'Закалка', desc: '−18% скорости замерзания за ранг', max: 3, active: false, icon: '🔥' },
  { id: 'fed', name: 'Выносливость', desc: '−15% расхода голода/жажды за ранг', max: 3, active: false, icon: '🍗' },
  { id: 'berserk', name: 'Берсерк', desc: '×1.6 урон в ближнем бою на 8с (K1)', max: 1, active: true, icon: '⚔️' },
  { id: 'heal', name: 'Знахарь', desc: 'Мгновенно +40 здоровья (K2)', max: 1, active: true, icon: '➕' },
];

export type Skills = Partial<Record<SkillId, number>>;

export interface Progress {
  xp: number;
  skills: Skills;
}

/** Уровень по опыту: lvl = floor(sqrt(xp/40)). lvl5 ≈ 1000xp, lvl10 ≈ 4000. */
export function levelForXp(xp: number): number {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 40));
}
export function xpForLevel(lvl: number): number {
  return lvl * lvl * 40;
}
export function spentPoints(skills: Skills): number {
  return (Object.values(skills) as number[]).reduce((a, b) => a + (b ?? 0), 0);
}
export function pointsAvailable(p: Progress): number {
  return levelForXp(p.xp) - spentPoints(p.skills);
}

// эффекты навыков
export const maxHpFor = (s: Skills): number => 100 + (s.tough ?? 0) * 15;
export const dmgReduction = (s: Skills): number => (s.armor ?? 0) * 0.05;
export const harvestMul = (s: Skills): number => 1 + (s.harvester ?? 0) * 0.15;
export const coldMul = (s: Skills): number => 1 - (s.warm ?? 0) * 0.18;
export const drainMul = (s: Skills): number => 1 - (s.fed ?? 0) * 0.15;

// активные навыки
export const BERSERK_MS = 8000;
export const BERSERK_CD = 45_000;
export const BERSERK_MUL = 1.6;
export const HEAL_AMOUNT = 40;
export const HEAL_CD = 60_000;

// награды опыта
export const XP_HARVEST = 1;
export const XP_CRAFT = 6;
export const XP_BUILD = 3;
export const XP_KILL_PLAYER = 60;
export const XP_ANIMAL: Record<string, number> = { deer: 12, wolf: 22, bear: 60 };
