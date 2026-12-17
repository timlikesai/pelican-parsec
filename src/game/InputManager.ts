/**
 * InputManager — unified keyboard / virtual-pointer / gamepad input for
 * Pelican Parsec.
 *
 * Design notes:
 * - The main loop should call `poll()` exactly once per animation frame and
 *   accumulate the returned edge flags across fixed simulation steps
 *   (edges are latched on press and consumed by the next `poll()`).
 * - Held state is the union of keyboard-held actions, virtual-held actions
 *   (pointer sets + programmatic presses), and the current gamepad sample.
 *   Multiple keys/pointers can hold the same action; releasing one does not
 *   cancel another.
 * - Press edges (flapPressed, firePressed, pausePressed, mutePressed,
 *   confirmPressed, anyPressed) fire only on a *fresh* press: key repeat,
 *   extra keys/pointers for an already-held action, and redundant
 *   `setVirtual(action, true)` calls never re-trigger them.
 * - `anyPressed` latches on any accepted keydown (mapped or not), on every
 *   pointerdown, and on the first virtual press of an action — useful for
 *   "press any key" menus.
 * - Safe under Node/SSR: nothing touches `window`/`document`/`navigator` at
 *   module load; without a DOM the manager degrades to a no-op that still
 *   supports `setVirtual`/`releaseAll`/`poll`.
 */

export type GameAction = 'flap' | 'dive' | 'fire' | 'boost';

export interface InputFrame {
  /** flap is currently held (any source). */
  flapHeld: boolean;
  /** dive is currently held (any source). */
  diveHeld: boolean;
  /** boost is currently held (any source). */
  boostHeld: boolean;
  /** flap went down since the previous poll (edge, consumed by poll). */
  flapPressed: boolean;
  /** fire went down since the previous poll (edge, consumed by poll). */
  firePressed: boolean;
  /** pause was pressed since the previous poll (edge, consumed by poll). */
  pausePressed: boolean;
  /** mute was pressed since the previous poll (edge, consumed by poll). */
  mutePressed: boolean;
  /** confirm was pressed since the previous poll (edge, consumed by poll). */
  confirmPressed: boolean;
  /** any key/pointer/button was freshly pressed (edge, consumed by poll). */
  anyPressed: boolean;
}

export interface InputManagerOptions {
  /** Event target for keydown/keyup. Defaults to `window` when available. */
  target?: Window;
  /** Container whose `[data-action]` descendants become virtual buttons. */
  virtualRoot?: ParentNode | null;
  /** Set false to disable gamepad sampling. Enabled by default when the
   *  platform exposes `navigator.getGamepads`. */
  gamepad?: boolean;
}

/** Internal action set: the four gameplay actions plus UI-only bindings. */
type LogicalAction = GameAction | 'pause' | 'mute' | 'confirm';

type EdgeFlag =
  | 'flapPressed'
  | 'firePressed'
  | 'pausePressed'
  | 'mutePressed'
  | 'confirmPressed';


const KEY_BINDINGS: Readonly<Record<string, LogicalAction>> = {
  Space: 'flap',
  KeyW: 'flap',
  ArrowUp: 'flap',
  KeyS: 'dive',
  ArrowDown: 'dive',
  KeyF: 'fire',
  KeyX: 'fire',
  ShiftLeft: 'boost',
  ShiftRight: 'boost',
  Escape: 'pause',
  KeyP: 'pause',
  KeyM: 'mute',
  Enter: 'confirm',
  NumpadEnter: 'confirm',
};

/** Which frame edge a logical action latches on a fresh press (dive/boost are
 *  hold-only and have no press edge in InputFrame). */
const EDGE_FLAGS: Partial<Record<LogicalAction, EdgeFlag>> = {
  flap: 'flapPressed',
  fire: 'firePressed',
  pause: 'pausePressed',
  mute: 'mutePressed',
  confirm: 'confirmPressed',
};

function emptyHeld(): Record<GameAction, boolean> {
  return { flap: false, dive: false, fire: false, boost: false };
}

function isGameAction(value: unknown): value is GameAction {
  return (
    value === 'flap' || value === 'dive' || value === 'fire' || value === 'boost'
  );
}

/** True when the event target is an editable element — typing must never
 *  drive the game. Duck-typed so it also works without a full DOM. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable === true;
}


/**
 * True when Enter/Space belongs to a focused native control rather than the
 * game. Scoped to activation keys so F/W/S/Shift still work if a button holds
 * focus; duck-typed for the Node test environment.
 */
function isNativeActivationTarget(target: EventTarget | null, code: string): boolean {
  if (code !== 'Enter' && code !== 'NumpadEnter' && code !== 'Space') return false;
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: unknown; closest?: unknown; getAttribute?: unknown };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'BUTTON' || tag === 'SUMMARY') return true;
  if (tag === 'A' && typeof el.getAttribute === 'function' && el.getAttribute('href') !== null) return true;
  if (typeof el.closest === 'function') {
    try {
      return el.closest('button, a[href], summary, [role="button"]') !== null;
    } catch {
      return false;
    }
  }
  return false;
}

function hasModifierKeys(event: KeyboardEvent): boolean {
  return Boolean(event.ctrlKey || event.metaKey || event.altKey);
}
interface PadSample {
  held: Record<GameAction, boolean>;
  pause: boolean;
  confirm: boolean;
}

interface PadState extends Record<GameAction, boolean> {
  pause: boolean;
  confirm: boolean;
}

export class InputManager {
  private readonly gamepadEnabled: boolean;

  /** Per-action sets of held keyboard codes (multiple keys can map to one
   *  action; each is tracked so one keyup cannot cancel another keydown). */
  private readonly keyboardHeld = new Map<LogicalAction, Set<string>>();

  /** Pointer ids currently pressing each virtual action (multi-touch safe). */
  private readonly virtualPointers = new Map<GameAction, Set<number>>();
  /** Programmatic presses from setVirtual(); idempotent per action. */
  private readonly virtualProgrammatic = new Set<GameAction>();
  /** Elements bound as virtual buttons, for class cleanup on release/dispose. */
  private readonly virtualElements: Element[] = [];

  /** Latched press edges, consumed (cleared) by poll(). */
  private readonly edges = {
    flapPressed: false,
    firePressed: false,
    pausePressed: false,
    mutePressed: false,
    confirmPressed: false,
    anyPressed: false,
  };

  private usingTouch = false;
  private disposed = false;

  /** Gamepad edge-detection baselines, updated on every poll(). */
  private padPrev: PadState = {
    ...emptyHeld(),
    pause: false,
    confirm: false,
  };
  private padPrevButtons = new Set<number>();

  /** All bound listeners, so dispose() can remove every one of them. */
  private readonly listeners: Array<{
    target: EventTarget;
    type: string;
    handler: EventListener;
  }> = [];

  constructor(options: InputManagerOptions = {}) {
    const globalWindow = typeof window !== 'undefined' ? window : null;
    const target: EventTarget | null = options.target ?? globalWindow;
    this.gamepadEnabled =
      options.gamepad !== false &&
      typeof navigator !== 'undefined' &&
      typeof navigator.getGamepads === 'function';

    if (target) {
      this.listen(target, 'keydown', (event) =>
        this.onKeyDown(event as KeyboardEvent),
      );
      this.listen(target, 'keyup', (event) => this.onKeyUp(event as KeyboardEvent));
    }

    // Never leave keys stuck: window blur / hidden tab release everything.
    // Held state stays empty when focus returns until fresh input arrives.
    if (globalWindow) {
      this.listen(globalWindow, 'blur', () => this.releaseAll());
    }
    if (typeof document !== 'undefined') {
      this.listen(document, 'visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.releaseAll();
      });
    }

    const root = options.virtualRoot ?? null;
    if (root) this.bindVirtualRoot(root);
  }

  // ---------------------------------------------------------------- polling

  /**
   * Sample all sources once and return the current frame. Call exactly once
   * per animation frame; edge flags in the returned frame are consumed here
   * and will not repeat until the next fresh press.
   */
  poll(): InputFrame {
    const pad = this.sampleGamepad();

    const frame: InputFrame = {
      flapHeld: this.isHeld('flap', pad),
      diveHeld: this.isHeld('dive', pad),
      boostHeld: this.isHeld('boost', pad),
      flapPressed: this.edges.flapPressed,
      firePressed: this.edges.firePressed,
      pausePressed: this.edges.pausePressed,
      mutePressed: this.edges.mutePressed,
      confirmPressed: this.edges.confirmPressed,
      anyPressed: this.edges.anyPressed,
    };

    // Consume latched edges.
    this.edges.flapPressed = false;
    this.edges.firePressed = false;
    this.edges.pausePressed = false;
    this.edges.mutePressed = false;
    this.edges.confirmPressed = false;
    this.edges.anyPressed = false;

    return frame;
  }

  /** True if any source currently holds the action. */
  private isHeld(action: GameAction, pad: PadSample): boolean {
    return (
      this.isKeyboardHeld(action) ||
      this.isVirtualHeld(action) ||
      pad.held[action]
    );
  }

  private isKeyboardHeld(action: LogicalAction): boolean {
    const codes = this.keyboardHeld.get(action);
    return codes !== undefined && codes.size > 0;
  }

  private isVirtualHeld(action: LogicalAction): boolean {
    if (!isGameAction(action)) return false; // UI actions have no virtual source
    const pointers = this.virtualPointers.get(action);
    return (
      (pointers !== undefined && pointers.size > 0) ||
      this.virtualProgrammatic.has(action)
    );
  }

  // -------------------------------------------------------------- keyboard

  private onKeyDown(event: KeyboardEvent): void {
    if (this.disposed) return;
    // Let browser/OS shortcuts (Ctrl/Cmd/Alt combos) through untouched.
    if (hasModifierKeys(event)) return;
    // Never hijack typing in form fields.
    if (isEditableTarget(event.target)) return;

    const code = typeof event.code === 'string' ? event.code : '';
    if (isNativeActivationTarget(event.target, code)) return;
    const action: LogicalAction | undefined = KEY_BINDINGS[code];
    if (action !== undefined && typeof event.preventDefault === 'function') {
      // Mapped keys must not scroll/activate the page (also while repeating).
      event.preventDefault();
    }
    // Key repeat means "still held" — never re-latch edges.
    if (event.repeat) return;

    this.edges.anyPressed = true;
    if (action === undefined) return;

    let codes = this.keyboardHeld.get(action);
    if (!codes) {
      codes = new Set<string>();
      this.keyboardHeld.set(action, codes);
    }
    if (codes.has(code)) return; // duplicate keydown for an already-held code
    // Edge only when no keyboard/virtual source held this action yet, so a
    // second key for the same action does not re-trigger a press.
    const wasHeld = this.isKeyboardHeld(action) || this.isVirtualHeld(action);
    codes.add(code);
    if (!wasHeld) this.latchEdge(action);
  }

  private onKeyUp(event: KeyboardEvent): void {
    if (this.disposed) return;
    // Releases are always processed (no modifier/editable checks) so keys can
    // never get stuck when modifiers change mid-hold.
    const code = typeof event.code === 'string' ? event.code : '';
    const action: LogicalAction | undefined = KEY_BINDINGS[code];
    if (action === undefined) return;
    const codes = this.keyboardHeld.get(action);
    if (!codes) return;
    codes.delete(code);
    if (codes.size === 0) this.keyboardHeld.delete(action);
  }

  // ------------------------------------------------------------- virtual

  private bindVirtualRoot(root: ParentNode): void {
    let elements: { length: number; [index: number]: Element };
    try {
      elements = root.querySelectorAll('[data-action]');
    } catch {
      return; // exotic ParentNode impl — bind nothing rather than throw
    }
    for (let i = 0; i < elements.length; i++) {
      this.bindVirtualElement(elements[i]);
    }
  }

  private bindVirtualElement(el: Element): void {
    const attr =
      typeof el.getAttribute === 'function' ? el.getAttribute('data-action') : null;
    if (!isGameAction(attr)) return;
    const action = attr;

    const onDown = (event: Event) =>
      this.onPointerDown(event as PointerEvent, el, action);
    const onRelease = (event: Event) =>
      this.releasePointer(action, (event as PointerEvent).pointerId);
    const onLeave = (event: Event) => {
      const pe = event as PointerEvent;
      // While the pointer is captured the element keeps receiving its events
      // even if it strays off the button; only treat leave as a release when
      // capture is not holding the pointer.
      if (
        typeof el.hasPointerCapture === 'function' &&
        el.hasPointerCapture(pe.pointerId)
      ) {
        return;
      }
      this.releasePointer(action, pe.pointerId);
    };

    this.listen(el, 'pointerdown', onDown);
    this.listen(el, 'pointerup', onRelease);
    this.listen(el, 'pointercancel', onRelease);
    this.listen(el, 'pointerleave', onLeave);
    this.listen(el, 'lostpointercapture', onRelease);
    this.virtualElements.push(el);
  }

  private onPointerDown(
    event: PointerEvent,
    el: Element,
    action: GameAction,
  ): void {
    if (this.disposed) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (event.pointerType === 'touch') this.usingTouch = true;
    if (typeof el.setPointerCapture === 'function') {
      try {
        el.setPointerCapture(event.pointerId);
      } catch {
        // Best-effort: capture fails if the pointer is already gone.
      }
    }

    let pointers = this.virtualPointers.get(action);
    if (!pointers) {
      pointers = new Set<number>();
      this.virtualPointers.set(action, pointers);
    }
    // Edge only on the first pointer for this action (flap + fire on
    // different buttons stay independent; two fingers on one button do not).
    const wasHeld = this.isKeyboardHeld(action) || this.isVirtualHeld(action);
    pointers.add(event.pointerId);
    if (!wasHeld) this.latchEdge(action);
    this.edges.anyPressed = true;

    if (el.classList && typeof el.classList.add === 'function') {
      el.classList.add('is-active');
    }
  }

  private releasePointer(action: GameAction, pointerId: number): void {
    const pointers = this.virtualPointers.get(action);
    if (!pointers || !pointers.has(pointerId)) return; // idempotent
    pointers.delete(pointerId);
    if (pointers.size === 0) {
      this.virtualPointers.delete(action);
      // No pointers remain for this action: clear the visual state.
      for (const el of this.virtualElements) {
        if (
          typeof el.getAttribute === 'function' &&
          el.getAttribute('data-action') === action &&
          el.classList &&
          typeof el.classList.remove === 'function'
        ) {
          el.classList.remove('is-active');
        }
      }
    }
  }

  /**
   * Programmatic virtual press (touch buttons, AI, tests). Repeated `true`
   * calls are idempotent (no double count); `false` releases the press.
   */
  setVirtual(action: GameAction, pressed: boolean): void {
    if (this.disposed || !isGameAction(action)) return;
    if (pressed) {
      if (!this.virtualProgrammatic.has(action)) {
        const wasHeld = this.isKeyboardHeld(action) || this.isVirtualHeld(action);
        this.virtualProgrammatic.add(action);
        if (!wasHeld) this.latchEdge(action);
      }
      this.edges.anyPressed = true;
    } else {
      this.virtualProgrammatic.delete(action);
    }
  }

  /** True once any virtual pointer event reported pointerType 'touch'. */
  getUsingTouch(): boolean {
    return this.usingTouch;
  }

  // ---------------------------------------------------------- global state

  /**
   * Release keyboard, virtual and gamepad state and clear `is-active`
   * classes. Also clears unconsumed press edges, so a blur/pause can never
   * leak a stale "pressed" into the next frame.
   */
  releaseAll(): void {
    this.keyboardHeld.clear();
    this.virtualPointers.clear();
    this.virtualProgrammatic.clear();
    this.edges.flapPressed = false;
    this.edges.firePressed = false;
    this.edges.pausePressed = false;
    this.edges.mutePressed = false;
    this.edges.confirmPressed = false;
    this.edges.anyPressed = false;
    // Reset the gamepad baseline so a button physically held across the
    // blur re-edges exactly once when sampling resumes.
    this.padPrev = { ...emptyHeld(), pause: false, confirm: false };
    this.padPrevButtons.clear();
    for (const el of this.virtualElements) {
      if (el.classList && typeof el.classList.remove === 'function') {
        el.classList.remove('is-active');
      }
    }
  }

  /** Remove every listener and clear all state. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.releaseAll();
    for (const { target, type, handler } of this.listeners) {
      target.removeEventListener(type, handler);
    }
    this.listeners.length = 0;
    this.virtualElements.length = 0;
    this.disposed = true;
  }

  private listen(
    target: EventTarget,
    type: string,
    handler: (event: Event) => void,
  ): void {
    target.addEventListener(type, handler);
    this.listeners.push({ target, type, handler });
  }

  private latchEdge(action: LogicalAction): void {
    const flag = EDGE_FLAGS[action];
    if (flag !== undefined) this.edges[flag] = true;
  }

  // -------------------------------------------------------------- gamepad

  /**
   * Read all connected pads (OR-ed together), detect press edges against the
   * previous sample, and update the baselines. Every access is null-guarded:
   * missing pads, disconnected pads, and missing axes/buttons are safe.
   */
  private sampleGamepad(): PadSample {
    const held = emptyHeld();
    let pause = false;
    let confirm = false;

    if (!this.gamepadEnabled || this.disposed) {
      return { held, pause, confirm };
    }

    let pads: readonly (Gamepad | null)[] | null = null;
    try {
      pads = navigator.getGamepads();
    } catch {
      pads = null; // some environments throw when no pad is present
    }

    if (pads) {
      for (const pad of pads) {
        if (!pad) continue;
        held.flap =
          held.flap ||
          this.padButton(pad, 0) ||
          this.padButton(pad, 12) ||
          this.padAxis(pad, 1) < -0.55;
        held.dive =
          held.dive ||
          this.padButton(pad, 1) ||
          this.padButton(pad, 13) ||
          this.padAxis(pad, 1) > 0.55;
        held.fire = held.fire || this.padButton(pad, 2) || this.padTrigger(pad, 7);
        held.boost = held.boost || this.padButton(pad, 5) || this.padTrigger(pad, 6);
        pause = pause || this.padButton(pad, 9);
        confirm = confirm || this.padButton(pad, 0) || this.padButton(pad, 9);
      }
    }

    // Edge detection: latch when an input transitions off -> on this sample.
    if (held.flap && !this.padPrev.flap) this.edges.flapPressed = true;
    if (held.fire && !this.padPrev.fire) this.edges.firePressed = true;
    if (pause && !this.padPrev.pause) this.edges.pausePressed = true;
    if (confirm && !this.padPrev.confirm) this.edges.confirmPressed = true;

    // anyPressed: any individual button newly pressed this sample.
    const pressedNow = new Set<number>();
    if (pads) {
      for (const pad of pads) {
        if (!pad || !pad.buttons) continue;
        for (let i = 0; i < pad.buttons.length; i++) {
          const button = pad.buttons[i];
          if (button && this.isButtonOn(button)) pressedNow.add(i);
        }
      }
    }
    for (const index of pressedNow) {
      if (!this.padPrevButtons.has(index)) {
        this.edges.anyPressed = true;
        break;
      }
    }

    this.padPrev = { ...held, pause, confirm };
    this.padPrevButtons = pressedNow;

    return { held, pause, confirm };
  }

  /** Standard face/dpad buttons: pressed flag or analog value past 0.5. */
  private padButton(pad: Gamepad, index: number): boolean {
    const button = pad.buttons ? pad.buttons[index] : undefined;
    if (!button) return false;
    if (button.pressed) return true;
    return typeof button.value === 'number' && button.value > 0.5;
  }

  /** Triggers (LT/RT) use the lower 0.4 analog threshold from the spec. */
  private padTrigger(pad: Gamepad, index: number): boolean {
    const button = pad.buttons ? pad.buttons[index] : undefined;
    if (!button) return false;
    if (typeof button.value === 'number' && button.value > 0.4) return true;
    return button.pressed === true;
  }

  private isButtonOn(button: GamepadButton): boolean {
    if (button.pressed) return true;
    return typeof button.value === 'number' && button.value > 0.5;
  }

  /** Axis value, or 0 when the pad exposes no such axis. */
  private padAxis(pad: Gamepad, index: number): number {
    const value = pad.axes ? pad.axes[index] : undefined;
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }
}

