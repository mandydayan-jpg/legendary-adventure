import type { Input } from '../shared/core.ts';
import { BTN } from '../shared/core.ts';
import { clamp } from '../shared/math.ts';

/** What the keys and buttons can ask for besides moving and shooting. */
export type Action = 'menu' | 'status' | 'person' | 'sight' | 'nade' | 'shell' | 'trigger' | 'detonate' | 'night' | 'role1' | 'role2' | 'role3' | 'role4' | 'role5' | 'role6';

const MOVE: Readonly<Record<string, readonly [number, number]>> = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
const HOLD: Readonly<Record<string, number>> = { ShiftLeft: BTN.SPRINT, ShiftRight: BTN.SPRINT, Space: BTN.JUMP, KeyR: BTN.RELOAD, KeyX: BTN.MODE, KeyG: BTN.THROW };
const TAP: Readonly<Record<string, Action>> = {
  Tab: 'menu', KeyM: 'menu', KeyP: 'status', KeyV: 'person', KeyT: 'sight', KeyH: 'nade', KeyB: 'shell', KeyZ: 'trigger', KeyQ: 'detonate', KeyN: 'night',
  Digit1: 'role1', Digit2: 'role2', Digit3: 'role3', Digit4: 'role4', Digit5: 'role5', Digit6: 'role6',
};
/** Turn per pixel at the widest view. */
const MOUSE = 0.0021;
const FINGER = 0.0046;
const STICK = 58;
const PITCH = 1.45;

interface Finger {
  kind: 'move' | 'look' | 'button';
  x: number;
  y: number;
  /** Start of the stick. */
  ox: number;
  oy: number;
  /** Buttons that stay down as long as the finger does, and whether it also turns the view. */
  b: number;
  turns: boolean;
  el: HTMLElement | null;
}

/** Keyboard and mouse or fingers become one stream of intent. Keys are read by position, so a Hebrew keyboard layout works the same. */
export class Controls {
  yaw = 0;
  pitch = 0;
  sensitivity = 1;
  /** Slower turning through a sight: tangent of half the view angle, relative to the widest view. */
  zoom = 1;
  /** Extra slowness when a finger passes over a target. */
  friction = 1;
  enabled = false;
  crouch = false;
  aimToggle = false;
  /** True when the browser refused to capture the mouse: then the view also turns while the pointer is near an edge. */
  free = false;
  touch: boolean;
  /** Key for doors, vehicles and charges, chosen in the menu. */
  useKey = 'KeyE';
  onAction: (a: Action) => void = () => {};
  onRelease: () => void = () => {};
  /** Place of the stick on the screen for the picture of it, null when it is not in use. */
  stick: { ox: number; oy: number; x: number; y: number } | null = null;
  private readonly root: HTMLElement;
  private readonly keys = new Set<string>();
  private readonly fingers = new Map<number, Finger>();
  private mouse = 0;
  private taps = 0;
  private seq = 0;
  private wanted = false;
  /** The mouse could be captured before. A refusal then only means that it came too soon after the last release. */
  private worked = false;
  private edgeX = 0;
  private edgeY = 0;
  private readonly cmds: number[] = [];

  constructor(root: HTMLElement, touch: boolean) {
    this.root = root;
    this.touch = touch;
    addEventListener('keydown', (e) => this.key(e, true));
    addEventListener('keyup', (e) => this.key(e, false));
    addEventListener('blur', () => this.clear());
    document.addEventListener('visibilitychange', () => document.hidden && this.clear());
    root.addEventListener('pointerdown', (e) => this.down(e));
    addEventListener('pointermove', (e) => this.moved(e));
    addEventListener('pointerup', (e) => this.up(e));
    addEventListener('pointercancel', (e) => this.up(e));
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    root.addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      this.onAction('sight');
    }, { passive: false });
    // Pinching, double taps and pulling the page would take the game out of the hands.
    for (const t of ['touchstart', 'touchmove', 'gesturestart']) root.addEventListener(t, (e) => this.enabled && e.cancelable && e.preventDefault(), { passive: false });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement === root) {
        this.free = false;
        this.worked = this.wanted = true;
      } else if (this.wanted && !this.free) {
        this.wanted = false;
        this.clear();
        this.onRelease();
      }
    });
    document.addEventListener('pointerlockerror', () => this.unlocked());
  }

  get locked(): boolean {
    return document.pointerLockElement === this.root;
  }

  /** Takes the mouse. Must be called from a click. */
  capture(): void {
    if (this.touch || this.locked) return;
    this.wanted = true;
    if (!this.root.requestPointerLock) {
      this.unlocked();
      return;
    }
    try {
      const p = this.root.requestPointerLock({ unadjustedMovement: true }) as unknown as Promise<void> | undefined;
      p?.catch(() => {
        // Raw movement is not known everywhere, the plain version is.
        const again = this.root.requestPointerLock() as unknown as Promise<void> | undefined;
        again?.catch(() => this.unlocked());
      });
    } catch {
      this.unlocked();
    }
  }
  release(): void {
    this.wanted = false;
    if (this.locked) document.exitPointerLock();
    this.clear();
  }
  private unlocked(): void {
    if (this.worked) this.wanted = false;
    else this.free = true;
  }

  clear(): void {
    this.keys.clear();
    for (const f of this.fingers.values()) f.el?.classList.remove('on');
    this.fingers.clear();
    this.mouse = this.taps = 0;
    this.edgeX = this.edgeY = 0;
    this.aimToggle = false;
    this.stick = null;
  }

  /** Single command for the simulation, see CMD. */
  command(c: number): void {
    this.cmds.push(c);
  }

  private held(code: string): number {
    return code === this.useKey ? BTN.USE : (HOLD[code] ?? 0);
  }

  private key(e: KeyboardEvent, on: boolean): void {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const t = e.target as HTMLElement | null;
    if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && e.code !== 'Tab') return;
    const act = TAP[e.code];
    if (act === 'menu' || act === 'status') {
      e.preventDefault();
      if (on && !e.repeat) this.onAction(act);
      return;
    }
    if (!this.enabled) return;
    const b = this.held(e.code);
    if (MOVE[e.code] || b || act || e.code === 'KeyC') e.preventDefault();
    if (!on) {
      this.keys.delete(e.code);
      return;
    }
    if (e.repeat) return;
    this.keys.add(e.code);
    this.taps |= b;
    if (e.code === 'KeyC') this.crouch = !this.crouch;
    if (act) this.onAction(act);
  }

  private down(e: PointerEvent): void {
    if (!this.enabled) return;
    if (e.pointerType === 'mouse') {
      this.touch = false;
      if (!this.locked && !this.free) {
        this.capture();
        return;
      }
      const b = e.button === 0 ? BTN.FIRE : e.button === 2 ? BTN.ADS : 0;
      this.mouse |= b;
      this.taps |= b;
      return;
    }
    e.preventDefault();
    this.touch = true;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-b],[data-act]');
    if (el?.dataset.act) {
      const a = el.dataset.act;
      if (a === 'crouch') this.crouch = !this.crouch;
      else if (a === 'ads') this.aimToggle = !this.aimToggle;
      else this.onAction(a as Action);
    }
    const b = Number(el?.dataset.b ?? 0);
    this.taps |= b;
    el?.classList.add('on');
    const left = e.clientX < innerWidth * 0.42 && !el;
    const kind = el ? 'button' : left && ![...this.fingers.values()].some((f) => f.kind === 'move') ? 'move' : 'look';
    this.fingers.set(e.pointerId, { kind, x: e.clientX, y: e.clientY, ox: e.clientX, oy: e.clientY, b, turns: !el || el.dataset.turn !== undefined, el });
  }

  private moved(e: PointerEvent): void {
    if (!this.enabled) return;
    if (e.pointerType === 'mouse') {
      if (!this.locked && !this.free) return;
      // Some browsers report a huge jump right after the mouse was captured.
      const dx = clamp(e.movementX, -400, 400);
      const dy = clamp(e.movementY, -400, 400);
      this.turn(-dx * MOUSE, -dy * MOUSE);
      if (this.free) {
        const m = 0.07;
        const x = e.clientX / innerWidth;
        const y = e.clientY / innerHeight;
        this.edgeX = x < m ? 1 - x / m : x > 1 - m ? -(1 - (1 - x) / m) : 0;
        this.edgeY = y < m ? 1 - y / m : y > 1 - m ? -(1 - (1 - y) / m) : 0;
      }
      return;
    }
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    const dx = e.clientX - f.x;
    const dy = e.clientY - f.y;
    f.x = e.clientX;
    f.y = e.clientY;
    if (f.kind === 'move') {
      // The base follows a thumb that wanders off, so the way back is never long.
      const l = Math.hypot(f.x - f.ox, f.y - f.oy);
      if (l > STICK * 1.35) {
        f.ox += ((f.x - f.ox) / l) * (l - STICK * 1.35);
        f.oy += ((f.y - f.oy) / l) * (l - STICK * 1.35);
      }
    } else if (f.turns) {
      // Quick swipes turn further than slow ones.
      const k = FINGER * (0.75 + Math.min(1.1, Math.hypot(dx, dy) / 26)) * this.friction;
      this.turn(-dx * k, -dy * k * 0.85);
    }
  }

  private up(e: PointerEvent): void {
    if (e.pointerType === 'mouse') {
      this.mouse &= ~(e.button === 0 ? BTN.FIRE : e.button === 2 ? BTN.ADS : 0);
      return;
    }
    this.fingers.get(e.pointerId)?.el?.classList.remove('on');
    this.fingers.delete(e.pointerId);
  }

  private turn(yaw: number, pitch: number): void {
    const k = this.sensitivity * this.zoom;
    this.yaw += yaw * k;
    this.pitch = clamp(this.pitch + pitch * k, -PITCH, PITCH);
  }

  /** Once per picture. */
  update(dt: number): void {
    if (this.free && this.enabled && (this.edgeX || this.edgeY)) this.turn(this.edgeX * 2.4 * dt, this.edgeY * 1.6 * dt);
    let s: Controls['stick'] = null;
    for (const f of this.fingers.values()) if (f.kind === 'move') s = { ox: f.ox, oy: f.oy, x: f.x, y: f.y };
    this.stick = s;
  }

  /** Intent for one step of the simulation. Short taps are kept until they were seen once. */
  sample(): Input {
    let mx = 0;
    let mz = 0;
    let b = this.mouse | this.taps;
    this.taps = 0;
    for (const k of this.keys) {
      const m = MOVE[k];
      if (m) {
        mx += m[0];
        mz += m[1];
      }
      b |= this.held(k);
    }
    for (const f of this.fingers.values()) {
      if (f.kind === 'move') {
        const dx = (f.x - f.ox) / STICK;
        const dy = (f.oy - f.y) / STICK;
        const l = Math.hypot(dx, dy);
        if (l < 0.14) continue;
        const k = Math.min(1, (l - 0.14) / 0.72) / l;
        mx = dx * k;
        mz = dy * k;
        // Pushed all the way forward means running.
        if (l > 1.12 && dy > Math.abs(dx) * 1.3) b |= BTN.SPRINT;
      } else b |= f.b;
    }
    if (this.aimToggle) b |= BTN.ADS;
    if (b & BTN.SPRINT && mz > 0.5) {
      this.crouch = false;
      if (this.touch) this.aimToggle = false;
      if (this.touch) b &= ~BTN.ADS;
    }
    if (this.crouch) b |= BTN.CROUCH;
    if (!this.enabled) {
      mx = mz = 0;
      b &= BTN.CROUCH;
    }
    return { seq: ++this.seq, mx: clamp(mx, -1, 1), mz: clamp(mz, -1, 1), yaw: this.yaw, pitch: this.pitch, b, cmd: this.cmds.shift() ?? 0 };
  }
}
