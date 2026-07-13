// Управление: ПК (pointer lock + WASD) и тач (джойстик + камера пальцем).
import { MAX_PITCH } from '@p7/shared';

const JOY_RADIUS = 48;          // px хода стика
const LOOK_SENS_BASE = 0.0022;  // рад на px мыши
const TOUCH_SENS_BASE = 0.0035; // рад на px пальца

export interface InputSample {
  mx: number;
  my: number;
  jump: boolean;
  run: boolean;
}

export class Controller {
  yaw = Math.PI;
  pitch = 0;
  // основной ввод «грубый» = телефон/планшет; ноут с тачскрином остаётся ПК-схемой
  readonly isTouch = matchMedia('(pointer: coarse)').matches;

  private keys = new Set<string>();
  private jumpLatch = false;
  private runToggle = false;
  attackHeld = false;
  private joyId: number | null = null;
  private joyOrigin = { x: 0, y: 0 };
  private joyVec = { x: 0, y: 0 };
  private lookId: number | null = null;
  private lookLast = { x: 0, y: 0 };

  sens = Number(localStorage.getItem('p7.sens') ?? '1');
  invertY = localStorage.getItem('p7.invy') === '1';

  constructor(private canvas: HTMLCanvasElement) {
    if (this.isTouch) document.body.classList.add('touch');
    this.initKeyboardMouse();
    this.initTouch();
    this.initSettingsUI();
  }

  /** Снять текущий ввод; jump — одноразовая защёлка. */
  sample(): InputSample {
    let mx = 0, my = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    mx += this.joyVec.x;
    my += this.joyVec.y;
    const jump = this.jumpLatch;
    this.jumpLatch = false;
    const run = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.runToggle;
    return { mx, my, jump, run };
  }

  private addLook(dx: number, dy: number, sensBase: number): void {
    const s = sensBase * this.sens;
    this.yaw -= dx * s;
    this.pitch -= dy * s * (this.invertY ? -1 : 1);
    this.pitch = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, this.pitch));
  }

  private initKeyboardMouse(): void {
    const isTyping = (e: KeyboardEvent) =>
      e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    window.addEventListener('keydown', (e) => {
      if (isTyping(e)) return; // печатаем в чат — персонаж стоит
      if (e.code === 'Space') { this.jumpLatch = true; e.preventDefault(); }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      if (isTyping(e)) return;
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => this.keys.clear());

    this.canvas.addEventListener('click', () => {
      if (!this.isTouch && document.pointerLockElement !== this.canvas) {
        this.canvas.requestPointerLock();
      }
    });
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === this.canvas) {
        this.addLook(e.movementX, e.movementY, LOOK_SENS_BASE);
      }
    });
    // удар только когда мышь захвачена — клик захвата не бьёт
    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0 && document.pointerLockElement === this.canvas) this.attackHeld = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.attackHeld = false;
    });
  }

  private initTouch(): void {
    const joyEl = document.getElementById('joy') as HTMLElement;
    const thumb = joyEl.querySelector('.thumb') as HTMLElement;

    this.canvas.addEventListener('touchstart', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.clientX < window.innerWidth * 0.45 && this.joyId === null) {
          this.joyId = t.identifier;
          this.joyOrigin = { x: t.clientX, y: t.clientY };
          joyEl.style.display = 'block';
          joyEl.style.left = `${t.clientX - 60}px`;
          joyEl.style.top = `${t.clientY - 60}px`;
        } else if (this.lookId === null) {
          this.lookId = t.identifier;
          this.lookLast = { x: t.clientX, y: t.clientY };
        }
      }
      e.preventDefault();
    }, { passive: false });

    this.canvas.addEventListener('touchmove', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.joyId) {
          let dx = t.clientX - this.joyOrigin.x;
          let dy = t.clientY - this.joyOrigin.y;
          const len = Math.hypot(dx, dy);
          if (len > JOY_RADIUS) { dx *= JOY_RADIUS / len; dy *= JOY_RADIUS / len; }
          this.joyVec = { x: dx / JOY_RADIUS, y: -dy / JOY_RADIUS };
          thumb.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
        } else if (t.identifier === this.lookId) {
          this.addLook(t.clientX - this.lookLast.x, t.clientY - this.lookLast.y, TOUCH_SENS_BASE);
          this.lookLast = { x: t.clientX, y: t.clientY };
        }
      }
      e.preventDefault();
    }, { passive: false });

    const endTouch = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.joyId) {
          this.joyId = null;
          this.joyVec = { x: 0, y: 0 };
          joyEl.style.display = 'none';
          thumb.style.transform = 'translate(-50%, -50%)';
        } else if (t.identifier === this.lookId) {
          this.lookId = null;
        }
      }
    };
    this.canvas.addEventListener('touchend', endTouch);
    this.canvas.addEventListener('touchcancel', endTouch);

    const jumpBtn = document.getElementById('btn-jump') as HTMLButtonElement;
    jumpBtn.addEventListener('touchstart', (e) => { this.jumpLatch = true; e.preventDefault(); }, { passive: false });
    jumpBtn.addEventListener('click', () => { this.jumpLatch = true; });

    const atkBtn = document.getElementById('btn-atk') as HTMLButtonElement;
    atkBtn.addEventListener('touchstart', (e) => { this.attackHeld = true; e.preventDefault(); }, { passive: false });
    const atkEnd = (e: Event) => { this.attackHeld = false; e.preventDefault(); };
    atkBtn.addEventListener('touchend', atkEnd);
    atkBtn.addEventListener('touchcancel', atkEnd);

    const runBtn = document.getElementById('btn-run') as HTMLButtonElement;
    const toggleRun = (e?: Event) => {
      this.runToggle = !this.runToggle;
      runBtn.classList.toggle('on', this.runToggle);
      e?.preventDefault();
    };
    runBtn.addEventListener('touchstart', toggleRun, { passive: false });
    runBtn.addEventListener('click', (e) => { if (!this.isTouch) toggleRun(e); });
  }

  private initSettingsUI(): void {
    const panel = document.getElementById('settings') as HTMLElement;
    const sensInput = document.getElementById('sens') as HTMLInputElement;
    const sensVal = document.getElementById('sens-val') as HTMLElement;
    const invy = document.getElementById('invy') as HTMLInputElement;

    sensInput.value = String(this.sens);
    sensVal.textContent = `×${this.sens.toFixed(1)}`;
    invy.checked = this.invertY;

    document.getElementById('btn-set')!.addEventListener('click', () => {
      panel.classList.add('open');
      if (document.pointerLockElement) document.exitPointerLock();
    });
    document.getElementById('set-close')!.addEventListener('click', () => panel.classList.remove('open'));
    sensInput.addEventListener('input', () => {
      this.sens = Number(sensInput.value);
      sensVal.textContent = `×${this.sens.toFixed(1)}`;
      localStorage.setItem('p7.sens', String(this.sens));
    });
    const lowq = document.getElementById('lowq') as HTMLInputElement | null;
    if (lowq) {
      lowq.checked = localStorage.getItem('p7.lowq') === '1';
      lowq.addEventListener('change', () => {
        localStorage.setItem('p7.lowq', lowq.checked ? '1' : '0');
      });
    }
    invy.addEventListener('change', () => {
      this.invertY = invy.checked;
      localStorage.setItem('p7.invy', this.invertY ? '1' : '0');
    });
  }
}
