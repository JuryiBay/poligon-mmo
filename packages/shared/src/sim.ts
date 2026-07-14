// Симуляция движения игрока. Чистая функция: одинаково исполняется
// на сервере (авторитарно) и на клиенте (предсказание + реконсиляция).
import { terrainH, WORLD_RADIUS, MIN_FLOOR, PLAYER_RADIUS, resolveStatics, floorOverride, type Aabb } from './world.js';
import type { BuildColliders } from './build.js';

export const WALK_SPEED = 5.2;   // м/с — остров большой, ходим бодро
export const RUN_SPEED = 8.5;    // м/с
export const BOOST_SPEED_MUL = 1.5; // базовый множитель рывка (навык «Рывок»)
export const MAX_BOOST_MUL = 2.0;   // потолок ускорения (антиспидхак)
export const GRAVITY = 22;       // м/с²
export const JUMP_VEL = 7.5;     // м/с
export const EYE_HEIGHT = 1.62;  // камера над ногами, м
export const MAX_CMD_DT = 0.05;  // максимум времени в одной команде, с
export const MAX_PITCH = 1.45;   // рад

export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vy: number;
  yaw: number;
  pitch: number;
  grounded: boolean;
}

export interface InputCmd {
  seq: number;
  mx: number;   // -1..1 вправо
  my: number;   // -1..1 вперёд
  yaw: number;
  pitch: number;
  jump: boolean;
  run: boolean;
  boost?: number; // множитель ускорения (навыки бега); клиент заявляет, сервер верифицирует
  dt: number;   // секунды
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function groundAt(x: number, z: number, build?: BuildColliders): number {
  let floor = floorOverride(x, z, Math.max(terrainH(x, z), MIN_FLOOR));
  if (build) {
    for (const f of build.floors) {
      if (x >= f.minX && x <= f.maxX && z >= f.minZ && z <= f.maxZ && f.y > floor) {
        floor = f.y;
      }
    }
    for (const r of build.ramps) {
      if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
        const c = r.axis === 'z' ? z : x;
        const tt = Math.min(1, Math.max(0, Math.abs(c - r.c0) / 2));
        const y = r.y0 + (r.y1 - r.y0) * tt;
        if (y > floor) floor = y;
      }
    }
  }
  return floor;
}

/** Выталкивание из динамических AABB построек (та же логика, что и статика). */
function resolveBuild(x: number, z: number, aabbs: Aabb[]): { x: number; z: number } {
  let px = x, pz = z;
  for (const b of aabbs) {
    const minX = b.minX - PLAYER_RADIUS, maxX = b.maxX + PLAYER_RADIUS;
    const minZ = b.minZ - PLAYER_RADIUS, maxZ = b.maxZ + PLAYER_RADIUS;
    if (px > minX && px < maxX && pz > minZ && pz < maxZ) {
      const dxl = px - minX, dxr = maxX - px;
      const dzl = pz - minZ, dzr = maxZ - pz;
      const m = Math.min(dxl, dxr, dzl, dzr);
      if (m === dxl) px = minX;
      else if (m === dxr) px = maxX;
      else if (m === dzl) pz = minZ;
      else pz = maxZ;
    }
  }
  return { x: px, z: pz };
}

/** Один шаг симуляции. Возвращает НОВОЕ состояние (вход не мутируется). */
export function simStep(s: PlayerState, c: InputCmd, build?: BuildColliders): PlayerState {
  const dt = clamp(c.dt, 0.001, MAX_CMD_DT);
  const yaw = Number.isFinite(c.yaw) ? c.yaw : s.yaw;
  const pitch = clamp(Number.isFinite(c.pitch) ? c.pitch : s.pitch, -MAX_PITCH, MAX_PITCH);

  let mx = clamp(Number.isFinite(c.mx) ? c.mx : 0, -1, 1);
  let my = clamp(Number.isFinite(c.my) ? c.my : 0, -1, 1);
  const len = Math.hypot(mx, my);
  if (len > 1) { mx /= len; my /= len; }

  const boostMul = typeof c.boost === 'number' && c.boost > 1 ? Math.min(c.boost, MAX_BOOST_MUL) : 1;
  const speed = (c.run ? RUN_SPEED : WALK_SPEED) * boostMul;
  // three.js: yaw=0 смотрит в -Z
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  let nx = s.x + (fx * my + rx * mx) * speed * dt;
  let nz = s.z + (fz * my + rz * mx) * speed * dt;

  const r = Math.hypot(nx, nz);
  if (r > WORLD_RADIUS) { nx *= WORLD_RADIUS / r; nz *= WORLD_RADIUS / r; }
  ({ x: nx, z: nz } = resolveStatics(nx, nz));
  if (build && build.aabbs.length > 0) {
    ({ x: nx, z: nz } = resolveBuild(nx, nz, build.aabbs));
  }

  let vy = s.vy;
  let grounded = s.grounded;
  if (c.jump && grounded) { vy = JUMP_VEL; grounded = false; }
  vy -= GRAVITY * dt;
  let ny = s.y + vy * dt;

  const floor = groundAt(nx, nz, build);
  if (ny <= floor) { ny = floor; vy = 0; grounded = true; }
  else if (ny > floor + 0.002) { grounded = false; }

  return { x: nx, y: ny, z: nz, vy, yaw, pitch, grounded };
}

/** Проверка команды с клиента: сервер не верит ничему. */
export function isValidCmd(c: unknown): c is InputCmd {
  if (typeof c !== 'object' || c === null) return false;
  const o = c as Record<string, unknown>;
  return (
    typeof o.seq === 'number' && Number.isFinite(o.seq) &&
    typeof o.mx === 'number' && Number.isFinite(o.mx) &&
    typeof o.my === 'number' && Number.isFinite(o.my) &&
    typeof o.yaw === 'number' && Number.isFinite(o.yaw) &&
    typeof o.pitch === 'number' && Number.isFinite(o.pitch) &&
    typeof o.jump === 'boolean' &&
    typeof o.run === 'boolean' &&
    (o.boost === undefined || (typeof o.boost === 'number' && Number.isFinite(o.boost))) &&
    typeof o.dt === 'number' && Number.isFinite(o.dt) && o.dt > 0 && o.dt <= 1
  );
}
