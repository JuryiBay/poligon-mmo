// Локализация RU/EN. Статический текст — через data-i18n в HTML,
// динамический — через t('ключ', {параметры}).
export type Lang = 'ru' | 'en';

const DICT: Record<string, { ru: string; en: string }> = {
  // ── лендинг ──
  'lnd.badge': { ru: 'СЕКРЕТНЫЙ ОБЪЕКТ · ТАЙГА · 195X', en: 'CLASSIFIED SITE · TAIGA · 195X' },
  'lnd.sub': {
    ru: 'Заброшенный советский испытательный полигон. Руби лес, строй базу, куй оружие, держи её от других и от зверья. Голод, холод и ночь убивают. Онлайн, в браузере, с телефона.',
    en: 'An abandoned Soviet testing ground. Chop wood, build a base, forge weapons, defend it from others and the wildlife. Hunger, cold and night kill. Online, in the browser, on your phone.',
  },
  'lnd.feat.gather.t': { ru: '🪓 Добыча', en: '🪓 Gathering' },
  'lnd.feat.gather.d': { ru: 'лес, камень, шкуры, руда', en: 'wood, stone, hides, ore' },
  'lnd.feat.base.t': { ru: '🏠 База', en: '🏠 Base' },
  'lnd.feat.base.d': { ru: 'стройка, двери, шкаф, рейды', en: 'building, doors, cupboard, raids' },
  'lnd.feat.arsenal.t': { ru: '🔫 Арсенал', en: '🔫 Arsenal' },
  'lnd.feat.arsenal.d': { ru: 'лук, револьвер, снайперка, автомат, гранаты', en: 'bow, revolver, sniper, rifle, grenades' },
  'lnd.feat.pvp.t': { ru: '⚔ PvP + PvE', en: '⚔ PvP + PvE' },
  'lnd.feat.pvp.d': { ru: 'отряды, монстры, монументы, лут', en: 'squads, monsters, monuments, loot' },
  'lnd.feat.level.t': { ru: '📈 Прокачка', en: '📈 Progression' },
  'lnd.feat.level.d': { ru: 'XP, древо навыков, активки', en: 'XP, skill tree, active skills' },
  'lnd.feat.server.t': { ru: '🌐 Свой сервер', en: '🌐 Own server' },
  'lnd.feat.server.d': { ru: 'лобби, пароль, вайп-цикл', en: 'lobby, password, wipe cycle' },
  'lnd.play': { ru: '🎮 НАЧАТЬ ИГРУ', en: '🎮 START GAME' },
  'lnd.note': { ru: 'Бесплатно · играется в браузере и на телефоне', en: 'Free · plays in browser and on mobile' },
  // ── авторизация ──
  'auth.tagline': { ru: 'Войди, чтобы сохранять прогресс и базу', en: 'Sign in to save your progress and base' },
  'auth.login': { ru: 'Вход', en: 'Log in' },
  'auth.reg': { ru: 'Регистрация', en: 'Sign up' },
  'auth.email': { ru: 'Email', en: 'Email' },
  'auth.pass': { ru: 'Пароль', en: 'Password' },
  'auth.name': { ru: 'Позывной (для регистрации)', en: 'Callsign (for sign up)' },
  'auth.submit.login': { ru: 'ВОЙТИ', en: 'LOG IN' },
  'auth.submit.reg': { ru: 'СОЗДАТЬ АККАУНТ', en: 'CREATE ACCOUNT' },
  'auth.or': { ru: 'или', en: 'or' },
  'auth.tg': { ru: '✈ Через Telegram', en: '✈ Continue with Telegram' },
  'auth.guest': { ru: '👤 Играть гостём', en: '👤 Play as guest' },
  'auth.err.session': { ru: 'Сессия истекла — войди заново', en: 'Session expired — sign in again' },
  // ── стартовый экран ──
  'start.desc': {
    ru: 'Секретный советский полигон в тайге. Выживи. Построй. Удержи.',
    en: 'A secret Soviet range in the taiga. Survive. Build. Hold.',
  },
  'start.pc': { ru: 'ПК:', en: 'PC:' },
  'start.pc.keys': { ru: 'WASD + мышь · ЛКМ — бить/ставить · Shift — бег · Space — прыжок', en: 'WASD + mouse · LMB — hit/place · Shift — run · Space — jump' },
  'start.pc.keys2': { ru: 'B — стройка · C — крафт · TAB — инвентарь · E — взять/пить · F — есть', en: 'B — build · C — craft · TAB — inventory · E — take/drink · F — eat' },
  'start.phone': { ru: 'Телефон:', en: 'Phone:' },
  'start.phone.keys': { ru: 'левый палец — джойстик, правый — камера, кнопка АТАКА', en: 'left thumb — joystick, right — camera, ATTACK button' },
  'start.loop': {
    ru: 'Руби лес и камни → крафти копьё и лук → строй дом с костром → ешь ягоды, пей у воды, грейся у огня — ночь и север убивают.',
    en: 'Chop trees and rocks → craft a spear and bow → build a house with a campfire → eat berries, drink at water, warm by fire — night and the north kill.',
  },
  'start.help': {
    ru: 'Секретный советский полигон в тайге. Выживи. Построй. Удержи.<br><br><b style="color:#e8e4d8">ПК:</b> WASD + мышь · ЛКМ — бить/ставить · Shift — бег · Space — прыжок<br>B — стройка · C — крафт · TAB — инвентарь · E — взять/пить · F — есть<br><b style="color:#e8e4d8">Телефон:</b> левый палец — джойстик, правый — камера, кнопка АТАКА<br><br>Руби лес и камни → крафти копьё и лук → строй дом с костром → ешь ягоды, пей у воды, грейся у огня — ночь и север убивают.',
    en: 'A secret Soviet range in the taiga. Survive. Build. Hold.<br><br><b style="color:#e8e4d8">PC:</b> WASD + mouse · LMB — hit/place · Shift — run · Space — jump<br>B — build · C — craft · TAB — inventory · E — take/drink · F — eat<br><b style="color:#e8e4d8">Phone:</b> left thumb — joystick, right — camera, ATTACK button<br><br>Chop trees and rocks → craft a spear and bow → build a house with a campfire → eat berries, drink at water, warm by fire — night and the north kill.',
  },
  'start.callsign': { ru: 'Позывной', en: 'Callsign' },
  'start.team': { ru: 'Код отряда (не обязательно)', en: 'Squad code (optional)' },
  'start.teamnote': { ru: 'У кого одинаковый код отряда — общие двери, сундуки и Опорный пункт, и вы не раните друг друга', en: 'Same squad code = shared doors, chests and Tool Cupboard, and no friendly fire' },
  'start.server': { ru: 'Сервер:', en: 'Server:' },
  'start.lobby': { ru: '🌐 Выбрать / создать сервер', en: '🌐 Choose / create server' },
  'start.play': { ru: 'ВЫСАДИТЬСЯ', en: 'DEPLOY' },
  // ── общий UI / HUD ──
  'ui.build': { ru: 'стройка', en: 'build' },
  'ui.craft': { ru: 'крафт', en: 'craft' },
  'ui.map': { ru: 'карта', en: 'map' },
  'ui.inv': { ru: 'инвентарь', en: 'inventory' },
  'ui.leaders': { ru: 'лидеры', en: 'leaders' },
  'ui.rotate': { ru: 'Поверни телефон<br>горизонтально', en: 'Rotate your phone<br>to landscape' },
  'ui.rotate.note': { ru: 'ПОЛИГОН‑7 с джойстиком играется в ландшафте', en: 'ПОЛИГОН‑7 with a joystick plays in landscape' },
  'lang.name': { ru: 'RU', en: 'EN' },
  // ── настройки ──
  'set.title': { ru: 'УПРАВЛЕНИЕ', en: 'CONTROLS' },
  'set.lang': { ru: 'Язык / Language', en: 'Language / Язык' },
  'set.sens': { ru: 'Чувствительность камеры:', en: 'Camera sensitivity:' },
  'set.invy': { ru: 'Инверсия Y', en: 'Invert Y' },
  'set.eco': { ru: 'Эко-режим (слабый телефон)<br><small style="color:var(--fog)">вступит после перезахода</small>', en: 'Eco mode (weak phone)<br><small style="color:var(--fog)">applies after rejoin</small>' },
  'set.editbtns': { ru: '✥ РЕДАКТОР КНОПОК', en: '✥ EDIT BUTTONS' },
  'set.done': { ru: 'ГОТОВО', en: 'DONE' },
};

let cur: Lang = ((): Lang => {
  const saved = (typeof localStorage !== 'undefined' && localStorage.getItem('p7.lang')) as Lang | null;
  if (saved === 'ru' || saved === 'en') return saved;
  const nav = typeof navigator !== 'undefined' ? navigator.language.toLowerCase() : 'ru';
  return nav.startsWith('ru') ? 'ru' : 'en';
})();

export function getLang(): Lang { return cur; }
export function setLang(l: Lang): void {
  cur = l;
  try { localStorage.setItem('p7.lang', l); } catch { /* ignore */ }
}

/** Перевод по ключу (+ подстановка {параметров}). Фолбэк — сам ключ. */
export function t(key: string, params?: Record<string, string | number>): string {
  const entry = DICT[key];
  let s = entry ? entry[cur] : key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
  return s;
}

/** Пройтись по DOM и проставить переводы: [data-i18n]=текст, [data-i18n-ph]=placeholder, [data-i18n-html]=innerHTML. */
export function applyI18n(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n!); });
  root.querySelectorAll<HTMLElement>('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml!); });
  root.querySelectorAll<HTMLInputElement>('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh!); });
}
