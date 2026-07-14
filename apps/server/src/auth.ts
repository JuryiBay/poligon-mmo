// Аутентификация: подписанные сессии (HMAC), пароли (scrypt), Google/Telegram верификация.
// Без внешних зависимостей — только node:crypto.
import { randomBytes, scryptSync, timingSafeEqual, createHmac, createHash } from 'node:crypto';

const SECRET = process.env.AUTH_SECRET || 'poligon7-dev-secret-change-in-prod';

// ── пароли (scrypt) ──────────────────────────────
export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 32);
  return salt.toString('hex') + ':' + hash.toString('hex');
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  try {
    const hash = scryptSync(pw, Buffer.from(saltHex, 'hex'), 32);
    const expected = Buffer.from(hashHex, 'hex');
    return hash.length === expected.length && timingSafeEqual(hash, expected);
  } catch { return false; }
}

// ── сессионные токены (HMAC-подпись, сервер контролирует uid) ──
export function signToken(uid: string, days = 60): string {
  const payload = Buffer.from(JSON.stringify({ uid, exp: Date.now() + days * 86_400_000 })).toString('base64url');
  const sig = createHmac('sha256', SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}
export function verifyToken(token: unknown): { uid: string } | null {
  if (typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot < 1) return null;
  const payload = token.slice(0, dot), sig = token.slice(dot + 1);
  const expect = createHmac('sha256', SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(expect);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { uid?: unknown; exp?: unknown };
    if (typeof d.uid !== 'string' || typeof d.exp !== 'number' || d.exp < Date.now()) return null;
    return { uid: d.uid };
  } catch { return null; }
}

// ── валидация ввода ──────────────────────────────
export function validEmail(v: unknown): v is string {
  return typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 120;
}
export function validPassword(v: unknown): v is string {
  return typeof v === 'string' && v.length >= 6 && v.length <= 100;
}

// ── Google: проверка ID-токена через tokeninfo ──
export interface GoogleUser { sub: string; email: string; name: string }
export async function verifyGoogle(credential: unknown): Promise<GoogleUser | null> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId || typeof credential !== 'string') return null;
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential));
    if (!r.ok) return null;
    const d = await r.json() as { aud?: string; sub?: string; email?: string; name?: string; email_verified?: string };
    if (d.aud !== clientId || !d.sub) return null;
    return { sub: d.sub, email: d.email ?? '', name: d.name ?? (d.email?.split('@')[0] ?? 'Игрок') };
  } catch { return null; }
}

// ── Telegram Login Widget: проверка HMAC ──
export interface TgUser { id: string; name: string }
export function verifyTelegram(data: Record<string, unknown>): TgUser | null {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken || typeof data.hash !== 'string' || typeof data.id === 'undefined') return null;
  const hash = data.hash;
  const pairs: string[] = [];
  for (const k of Object.keys(data).sort()) {
    if (k === 'hash') continue;
    pairs.push(`${k}=${String(data[k])}`);
  }
  const checkString = pairs.join('\n');
  const secretKey = createHash('sha256').update(botToken).digest();
  const hmac = createHmac('sha256', secretKey).update(checkString).digest('hex');
  if (hmac !== hash) return null;
  // защита от старых данных (24ч)
  const authDate = Number(data.auth_date);
  if (Number.isFinite(authDate) && Date.now() / 1000 - authDate > 86_400) return null;
  const name = String(data.username || data.first_name || 'Игрок');
  return { id: String(data.id), name };
}

/** Провайдеры, доступные на этом сервере (для клиента). */
export function authProviders(): { email: boolean; google: boolean; telegram: boolean; googleClientId?: string } {
  return {
    email: true,
    google: !!process.env.GOOGLE_CLIENT_ID,
    telegram: !!process.env.TELEGRAM_BOT_TOKEN,
    googleClientId: process.env.GOOGLE_CLIENT_ID,
  };
}
