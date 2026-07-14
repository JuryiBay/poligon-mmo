import { describe, expect, test } from 'vitest';
import { signToken, verifyToken, hashPassword, verifyPassword, validEmail, validPassword } from '../src/auth.js';

describe('auth', () => {
  test('подписанный токен: валиден, подделка/мусор отвергаются', () => {
    const tok = signToken('u:42');
    expect(verifyToken(tok)?.uid).toBe('u:42');
    // подделка подписи
    expect(verifyToken(tok.slice(0, -3) + 'xxx')).toBeNull();
    // подделка payload (сменить uid) ломает подпись
    const [, sig] = tok.split('.');
    const fakePayload = Buffer.from(JSON.stringify({ uid: 'u:1', exp: Date.now() + 1e9 })).toString('base64url');
    expect(verifyToken(fakePayload + '.' + sig)).toBeNull();
    expect(verifyToken('мусор')).toBeNull();
    expect(verifyToken(undefined)).toBeNull();
    expect(verifyToken('')).toBeNull();
  });

  test('истёкший токен отвергается', () => {
    const tok = signToken('u:1', -1); // уже истёк
    expect(verifyToken(tok)).toBeNull();
  });

  test('пароли: scrypt хэш проверяется, неверный не проходит', () => {
    const h = hashPassword('secret123');
    expect(h).toContain(':');
    expect(verifyPassword('secret123', h)).toBe(true);
    expect(verifyPassword('wrong', h)).toBe(false);
    expect(verifyPassword('secret123', 'битый')).toBe(false);
  });

  test('валидация email/пароля', () => {
    expect(validEmail('a@b.co')).toBe(true);
    expect(validEmail('нет')).toBe(false);
    expect(validEmail('a@b')).toBe(false);
    expect(validPassword('123456')).toBe(true);
    expect(validPassword('12345')).toBe(false);
  });
});
