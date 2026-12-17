import { afterEach, describe, expect, it } from 'vitest';
import { InputManager, type InputFrame } from './InputManager';

// ---------------------------------------------------------------------------
// Minimal Node-side fakes (vitest runs in the `node` environment — no jsdom).
// ---------------------------------------------------------------------------

type Listener = (event: unknown) => void;

class FakeEventTarget {
  private handlers = new Map<string, Set<Listener>>();

  addEventListener(type: string, handler: Listener): void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler);
  }

  removeEventListener(type: string, handler: Listener): void {
    this.handlers.get(type)?.delete(handler);
  }

  dispatch(type: string, event: object = {}): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const handler of Array.from(set)) handler(event);
  }

  listenerCount(type: string): number {
    return this.handlers.get(type)?.size ?? 0;
  }
}

interface KeyEventInit {
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: unknown;
}

interface FakeKeyboardEvent {
  code: string;
  repeat: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: unknown;
  preventDefault: () => void;
  wasDefaultPrevented: () => boolean;
}

function keyEvent(code: string, init: KeyEventInit = {}): FakeKeyboardEvent {
  let prevented = 0;
  return {
    code,
    repeat: init.repeat ?? false,
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    altKey: init.altKey ?? false,
    target: init.target ?? null,
    preventDefault: () => {
      prevented += 1;
    },
    wasDefaultPrevented: () => prevented > 0,
  };
}

class FakeElement {
  readonly classes = new Set<string>();
  readonly capturedPointers = new Set<number>();
  private attrs: Record<string, string>;
  private handlers = new Map<string, Set<Listener>>();
  readonly captureThrows: boolean;

  constructor(action: string | null, options: { captureThrows?: boolean } = {}) {
    this.attrs = action === null ? {} : { 'data-action': action };
    this.captureThrows = options.captureThrows ?? false;
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  readonly classList = {
    add: (name: string) => {
      this.classes.add(name);
    },
    remove: (name: string) => {
      this.classes.delete(name);
    },
    contains: (name: string) => this.classes.has(name),
  };

  setPointerCapture(pointerId: number): void {
    if (this.captureThrows) throw new Error('InvalidPointerId');
    this.capturedPointers.add(pointerId);
  }

  hasPointerCapture(pointerId: number): boolean {
    return this.capturedPointers.has(pointerId);
  }

  addEventListener(type: string, handler: Listener): void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler);
  }

  removeEventListener(type: string, handler: Listener): void {
    this.handlers.get(type)?.delete(handler);
  }

  dispatch(type: string, event: object = {}): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const handler of Array.from(set)) handler(event);
  }
}

class FakeRoot {
  private elements: FakeElement[];
  constructor(elements: FakeElement[]) {
    this.elements = elements;
  }
  querySelectorAll(selector: string): FakeElement[] {
    if (selector !== '[data-action]') return [];
    return this.elements.filter((el) => el.getAttribute('data-action') !== null);
  }
}

interface FakePointerEvent {
  pointerId: number;
  pointerType: string;
  preventDefault: () => void;
}

function pointerEvent(pointerId: number, pointerType = 'mouse'): FakePointerEvent {
  return {
    pointerId,
    pointerType,
    preventDefault: () => {},
  };
}

function expectEmptyFrame(frame: InputFrame): void {
  expect(frame).toEqual({
    flapHeld: false,
    diveHeld: false,
    boostHeld: false,
    flapPressed: false,
    firePressed: false,
    pausePressed: false,
    mutePressed: false,
    confirmPressed: false,
    anyPressed: false,
  });
}

// Stub globals for window/document/navigator, restored after each test.
const undoStack: Array<() => void> = [];

function stubGlobal(name: string, value: unknown): void {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
  undoStack.push(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete (globalThis as Record<string, unknown>)[name];
  });
}

afterEach(() => {
  while (undoStack.length) undoStack.pop()?.();
});

// ---------------------------------------------------------------------------

describe('InputManager (Node safety)', () => {
  it('constructs and polls without a window', () => {
    const manager = new InputManager();
    expectEmptyFrame(manager.poll());
    expect(manager.getUsingTouch()).toBe(false);
    manager.setVirtual('flap', true);
    expect(manager.poll().flapHeld).toBe(true);
    manager.releaseAll();
    expectEmptyFrame(manager.poll());
    manager.dispose();
    manager.dispose(); // idempotent
  });

  it('accepts gamepad:true under Node without throwing', () => {
    const manager = new InputManager({ gamepad: true });
    expectEmptyFrame(manager.poll());
    manager.dispose();
  });
});

describe('InputManager.setVirtual', () => {
  it('press edge fires once, held stays until release', () => {
    const manager = new InputManager();

    manager.setVirtual('flap', true);
    let frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(true);

    frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(false); // consumed

    manager.setVirtual('flap', false);
    frame = manager.poll();
    expect(frame.flapHeld).toBe(false);
    expect(frame.flapPressed).toBe(false);
  });

  it('repeated true calls do not double count; one false releases', () => {
    const manager = new InputManager();
    manager.setVirtual('fire', true);
    manager.setVirtual('fire', true);
    manager.setVirtual('fire', true);
    expect(manager.poll().firePressed).toBe(true); // single edge

    manager.setVirtual('fire', false);
    expect(manager.poll().flapHeld).toBe(false);
    // fire released by the single false:
    const frame = manager.poll();
    expect(frame.firePressed).toBe(false);
  });

  it('keeps actions independent', () => {
    const manager = new InputManager();
    manager.setVirtual('flap', true);
    manager.setVirtual('fire', true);
    const frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.firePressed).toBe(true);

    manager.setVirtual('flap', false);
    const next = manager.poll();
    expect(next.flapHeld).toBe(false);
    expect(next.firePressed).toBe(false); // fire edge was consumed earlier
  });

  it('releaseAll clears virtual state and pending edges', () => {
    const manager = new InputManager();
    manager.setVirtual('flap', true);
    manager.setVirtual('boost', true);
    manager.releaseAll();
    expectEmptyFrame(manager.poll());
  });
});

describe('InputManager keyboard', () => {
  function makeManager(): { manager: InputManager; target: FakeEventTarget } {
    const target = new FakeEventTarget();
    const manager = new InputManager({ target: target as unknown as Window });
    return { manager, target };
  }

  it('Space: hold + single edge, released on keyup', () => {
    const { manager, target } = makeManager();

    target.dispatch('keydown', keyEvent('Space'));
    let frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(true);
    expect(frame.anyPressed).toBe(true);

    frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(false);

    target.dispatch('keyup', keyEvent('Space'));
    frame = manager.poll();
    expect(frame.flapHeld).toBe(false);
  });

  it('event.repeat never re-triggers edges', () => {
    const { manager, target } = makeManager();
    target.dispatch('keydown', keyEvent('Space'));
    manager.poll(); // consume the first edge
    target.dispatch('keydown', keyEvent('Space', { repeat: true }));
    target.dispatch('keydown', keyEvent('Space', { repeat: true }));
    const frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(false);
    expect(frame.anyPressed).toBe(false);
  });

  it('two keys for one action: edge only on the first, hold is a union', () => {
    const { manager, target } = makeManager();

    target.dispatch('keydown', keyEvent('KeyW'));
    expect(manager.poll().flapPressed).toBe(true);

    target.dispatch('keydown', keyEvent('Space')); // second flap key
    let frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(false); // edge only on the first key

    target.dispatch('keyup', keyEvent('Space')); // release one key...
    frame = manager.poll();
    expect(frame.flapHeld).toBe(true); // ...the other keeps it held

    target.dispatch('keyup', keyEvent('KeyW'));
    frame = manager.poll();
    expect(frame.flapHeld).toBe(false);
  });

  it('keydown with ctrl/meta/alt is ignored entirely', () => {
    const { manager, target } = makeManager();
    target.dispatch('keydown', keyEvent('Space', { ctrlKey: true }));
    target.dispatch('keydown', keyEvent('KeyM', { metaKey: true }));
    target.dispatch('keydown', keyEvent('Escape', { altKey: true }));
    expectEmptyFrame(manager.poll());
  });

  it('keys targeted at editable elements are ignored', () => {
    const { manager, target } = makeManager();
    target.dispatch('keydown', keyEvent('Space', { target: { tagName: 'INPUT' } }));
    target.dispatch('keydown', keyEvent('KeyF', { target: { tagName: 'TEXTAREA' } }));
    target.dispatch('keydown', keyEvent('KeyM', { target: { tagName: 'SELECT' } }));
    target.dispatch(
      'keydown',
      keyEvent('Space', { target: { tagName: 'DIV', isContentEditable: true } }),
    );
    expectEmptyFrame(manager.poll());
  });


  it('Enter/Space on focused native controls are left to the browser', () => {
    const { manager, target } = makeManager();
    const enterButton = keyEvent('Enter', { target: { tagName: 'BUTTON' } });
    const spaceButton = keyEvent('Space', { target: { tagName: 'BUTTON' } });
    target.dispatch('keydown', enterButton);
    target.dispatch('keydown', spaceButton);
    expect(enterButton.wasDefaultPrevented()).toBe(false);
    expect(spaceButton.wasDefaultPrevented()).toBe(false);
    expectEmptyFrame(manager.poll());

    const spaceSummary = keyEvent('Space', { target: { tagName: 'SUMMARY' } });
    target.dispatch('keydown', spaceSummary);
    expect(spaceSummary.wasDefaultPrevented()).toBe(false);
    expectEmptyFrame(manager.poll());

    const nestedButton = keyEvent('Space', {
      target: { closest: (sel: string) => (sel.includes('button') ? {} : null) },
    });
    target.dispatch('keydown', nestedButton);
    expect(nestedButton.wasDefaultPrevented()).toBe(false);
    expectEmptyFrame(manager.poll());
  });

  it('gameplay keys still work while a native button holds focus', () => {
    const { manager, target } = makeManager();
    const fire = keyEvent('KeyF', { target: { tagName: 'BUTTON' } });
    target.dispatch('keydown', fire);
    expect(fire.wasDefaultPrevented()).toBe(true);
    expect(manager.poll().firePressed).toBe(true);
  });

  it('preventDefault is called for mapped keys only', () => {
    const { manager, target } = makeManager();
    const mapped = keyEvent('Space');
    const unmapped = keyEvent('KeyA');
    target.dispatch('keydown', mapped);
    target.dispatch('keydown', unmapped);
    expect(mapped.wasDefaultPrevented()).toBe(true);
    expect(unmapped.wasDefaultPrevented()).toBe(false);
    manager.poll();
  });

  it('unmapped keys still latch anyPressed', () => {
    const { manager, target } = makeManager();
    target.dispatch('keydown', keyEvent('KeyA'));
    const frame = manager.poll();
    expect(frame.anyPressed).toBe(true);
    expect(frame.flapHeld).toBe(false);
  });

  it('maps pause / mute / confirm / dive / boost keys', () => {
    const { manager, target } = makeManager();

    target.dispatch('keydown', keyEvent('Escape'));
    let frame = manager.poll();
    expect(frame.pausePressed).toBe(true);

    target.dispatch('keydown', keyEvent('KeyM'));
    frame = manager.poll();
    expect(frame.mutePressed).toBe(true);

    target.dispatch('keydown', keyEvent('Enter'));
    frame = manager.poll();
    expect(frame.confirmPressed).toBe(true);

    target.dispatch('keydown', keyEvent('ArrowDown'));
    frame = manager.poll();
    expect(frame.diveHeld).toBe(true);

    target.dispatch('keydown', keyEvent('ShiftRight'));
    frame = manager.poll();
    expect(frame.boostHeld).toBe(true);

    target.dispatch('keydown', keyEvent('KeyX'));
    frame = manager.poll();
    expect(frame.firePressed).toBe(true);
  });

  it('keyup releases even when modifiers changed mid-hold (no stuck keys)', () => {
    const { manager, target } = makeManager();
    target.dispatch('keydown', keyEvent('Space'));
    expect(manager.poll().flapHeld).toBe(true);
    target.dispatch('keyup', keyEvent('Space', { ctrlKey: true }));
    expect(manager.poll().flapHeld).toBe(false);
  });
});

describe('InputManager virtual controls', () => {
  it('supports multi-touch across actions with is-active classes', () => {
    const flapBtn = new FakeElement('flap');
    const fireBtn = new FakeElement('fire');
    const root = new FakeRoot([flapBtn, fireBtn]);
    const manager = new InputManager({ virtualRoot: root as unknown as ParentNode });

    flapBtn.dispatch('pointerdown', pointerEvent(1, 'touch'));
    fireBtn.dispatch('pointerdown', pointerEvent(2, 'touch'));

    let frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(true);
    expect(frame.firePressed).toBe(true);
    expect(manager.getUsingTouch()).toBe(true);
    expect(flapBtn.classes.has('is-active')).toBe(true);
    expect(fireBtn.classes.has('is-active')).toBe(true);

    // Release only the flap pointer; fire must stay held.
    flapBtn.dispatch('pointerup', pointerEvent(1, 'touch'));
    frame = manager.poll();
    expect(frame.flapHeld).toBe(false);
    expect(flapBtn.classes.has('is-active')).toBe(false);

    fireBtn.dispatch('pointercancel', pointerEvent(2, 'touch'));
    frame = manager.poll();
    expect(frame.flapHeld).toBe(false);
    expect(fireBtn.classes.has('is-active')).toBe(false);
  });

  it('two pointers on the same action: one edge, hold until both release', () => {
    const flapBtn = new FakeElement('flap');
    const root = new FakeRoot([flapBtn]);
    const manager = new InputManager({ virtualRoot: root as unknown as ParentNode });

    flapBtn.dispatch('pointerdown', pointerEvent(1, 'touch'));
    expect(manager.poll().flapPressed).toBe(true);

    flapBtn.dispatch('pointerdown', pointerEvent(3, 'touch'));
    let frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(false); // no second edge

    flapBtn.dispatch('pointerup', pointerEvent(1, 'touch'));
    frame = manager.poll();
    expect(frame.flapHeld).toBe(true); // pointer 3 still down

    flapBtn.dispatch('pointerup', pointerEvent(3, 'touch'));
    frame = manager.poll();
    expect(frame.flapHeld).toBe(false);
    expect(flapBtn.classes.has('is-active')).toBe(false);
  });

  it('ignores elements whose data-action is not a GameAction', () => {
    const bad = new FakeElement('explode');
    const root = new FakeRoot([bad]);
    const manager = new InputManager({ virtualRoot: root as unknown as ParentNode });
    bad.dispatch('pointerdown', pointerEvent(1));
    expectEmptyFrame(manager.poll());
    expect(bad.classes.has('is-active')).toBe(false);
  });

  it('pointerleave releases when the pointer is not captured', () => {
    const flapBtn = new FakeElement('flap', { captureThrows: true });
    const root = new FakeRoot([flapBtn]);
    const manager = new InputManager({ virtualRoot: root as unknown as ParentNode });

    flapBtn.dispatch('pointerdown', pointerEvent(1));
    expect(manager.poll().flapHeld).toBe(true);

    flapBtn.dispatch('pointerleave', pointerEvent(1));
    expect(manager.poll().flapHeld).toBe(false);
  });

  it('pointerleave is ignored while the pointer is captured', () => {
    const flapBtn = new FakeElement('flap');
    const root = new FakeRoot([flapBtn]);
    const manager = new InputManager({ virtualRoot: root as unknown as ParentNode });

    flapBtn.dispatch('pointerdown', pointerEvent(1));
    expect(flapBtn.capturedPointers.has(1)).toBe(true);

    flapBtn.dispatch('pointerleave', pointerEvent(1)); // strayed, still captured
    expect(manager.poll().flapHeld).toBe(true);

    flapBtn.dispatch('pointerup', pointerEvent(1));
    expect(manager.poll().flapHeld).toBe(false);
  });

  it('setVirtual integrates with pointer holds (union)', () => {
    const flapBtn = new FakeElement('flap');
    const root = new FakeRoot([flapBtn]);
    const manager = new InputManager({ virtualRoot: root as unknown as ParentNode });

    manager.setVirtual('flap', true);
    const first = manager.poll();
    expect(first.flapHeld).toBe(true);
    expect(first.flapPressed).toBe(true); // programmatic press is a fresh press

    flapBtn.dispatch('pointerdown', pointerEvent(1, 'touch'));
    const frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(false); // already held — no second edge

    flapBtn.dispatch('pointerup', pointerEvent(1, 'touch'));
    expect(manager.poll().flapHeld).toBe(true); // setVirtual still holds

    manager.setVirtual('flap', false);
    expect(manager.poll().flapHeld).toBe(false);
  });
});

describe('InputManager blur / visibility / dispose', () => {
  it('window blur releases held keys and clears classes', () => {
    const fakeWindow = new FakeEventTarget();
    stubGlobal('window', fakeWindow);

    const keyTarget = new FakeEventTarget();
    const flapBtn = new FakeElement('flap');
    const root = new FakeRoot([flapBtn]);
    const manager = new InputManager({
      target: keyTarget as unknown as Window,
      virtualRoot: root as unknown as ParentNode,
    });

    keyTarget.dispatch('keydown', keyEvent('Space'));
    flapBtn.dispatch('pointerdown', pointerEvent(1, 'touch'));
    expect(manager.poll().flapHeld).toBe(true);

    fakeWindow.dispatch('blur');
    expectEmptyFrame(manager.poll());
    expect(flapBtn.classes.has('is-active')).toBe(false);

    // Held stays empty until fresh input arrives.
    expectEmptyFrame(manager.poll());
  });

  it('visibilitychange hidden releases everything', () => {
    const fakeDocument = new FakeEventTarget();
    stubGlobal('document', fakeDocument);

    const keyTarget = new FakeEventTarget();
    const manager = new InputManager({ target: keyTarget as unknown as Window });
    keyTarget.dispatch('keydown', keyEvent('Space'));
    expect(manager.poll().flapHeld).toBe(true);

    Object.defineProperty(fakeDocument, 'visibilityState', { value: 'hidden', configurable: true });
    fakeDocument.dispatch('visibilitychange');
    expectEmptyFrame(manager.poll());
  });

  it('visibilitychange visible does not restore anything', () => {
    const fakeDocument = new FakeEventTarget();
    stubGlobal('document', fakeDocument);

    const keyTarget = new FakeEventTarget();
    const manager = new InputManager({ target: keyTarget as unknown as Window });
    keyTarget.dispatch('keydown', keyEvent('Space'));

    Object.defineProperty(fakeDocument, 'visibilityState', { value: 'hidden', configurable: true });
    fakeDocument.dispatch('visibilitychange');
    Object.defineProperty(fakeDocument, 'visibilityState', { value: 'visible', configurable: true });
    fakeDocument.dispatch('visibilitychange');
    expectEmptyFrame(manager.poll());
  });

  it('dispose removes listeners and clears state', () => {
    const keyTarget = new FakeEventTarget();
    const flapBtn = new FakeElement('flap');
    const root = new FakeRoot([flapBtn]);
    const manager = new InputManager({
      target: keyTarget as unknown as Window,
      virtualRoot: root as unknown as ParentNode,
    });

    keyTarget.dispatch('keydown', keyEvent('Space'));
    flapBtn.dispatch('pointerdown', pointerEvent(1, 'touch'));
    manager.dispose();

    expect(keyTarget.listenerCount('keydown')).toBe(0);
    expect(keyTarget.listenerCount('keyup')).toBe(0);
    expect(flapBtn.classes.has('is-active')).toBe(false);

    // Events after dispose are inert.
    keyTarget.dispatch('keydown', keyEvent('Space'));
    flapBtn.dispatch('pointerdown', pointerEvent(2, 'touch'));
    expectEmptyFrame(manager.poll());
  });
});

describe('InputManager gamepad', () => {
  function fakePad(overrides: {
    buttons?: Array<{ pressed?: boolean; value?: number } | undefined>;
    axes?: number[];
  }): unknown {
    return { connected: true, buttons: overrides.buttons ?? [], axes: overrides.axes ?? [] };
  }

  function stubGamepads(pads: unknown[]): void {
    stubGlobal('navigator', { getGamepads: () => pads });
  }

  it('button 0 flaps and confirms with a single edge', () => {
    const pad = fakePad({ buttons: [{ pressed: true, value: 1 }] });
    stubGamepads([pad, null]);
    const manager = new InputManager({ gamepad: true });

    let frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(true);
    expect(frame.confirmPressed).toBe(true); // button 0 is also confirm
    expect(frame.anyPressed).toBe(true);

    frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(false); // no repeat while held
  });

  it('d-pad, triggers and stick map correctly', () => {
    const buttons: Array<{ pressed?: boolean; value?: number } | undefined> =
      new Array(14).fill(undefined);
    buttons[12] = { pressed: true, value: 1 }; // d-pad up
    buttons[13] = { pressed: true, value: 1 }; // d-pad down
    buttons[7] = { value: 0.8 }; // RT
    buttons[6] = { value: 0.5 }; // LT
    stubGamepads([fakePad({ buttons })]);
    const manager = new InputManager({ gamepad: true });

    const frame = manager.poll();
    expect(frame.flapHeld).toBe(true); // d-pad up
    expect(frame.diveHeld).toBe(true); // d-pad down
    expect(frame.firePressed).toBe(true); // RT > 0.4
    expect(frame.boostHeld).toBe(true); // LT > 0.4
  });

  it('left stick up flaps', () => {
    stubGamepads([fakePad({ axes: [0, -1] })]);
    const manager = new InputManager({ gamepad: true });
    expect(manager.poll().flapHeld).toBe(true);
  });

  it('handles missing pads, missing buttons and missing axes safely', () => {
    stubGamepads([null, {}, { buttons: undefined, axes: undefined }]);
    const manager = new InputManager({ gamepad: true });
    expectEmptyFrame(manager.poll());
  });

  it('gamepad:false disables sampling', () => {
    const pad = fakePad({ buttons: [{ pressed: true, value: 1 }] });
    stubGamepads([pad]);
    const manager = new InputManager({ gamepad: false });
    expectEmptyFrame(manager.poll());
  });

  it('keyboard and gamepad held states union', () => {
    const pad = fakePad({ buttons: [{ pressed: true, value: 1 }] });
    stubGamepads([pad]);
    const keyTarget = new FakeEventTarget();
    const manager = new InputManager({
      target: keyTarget as unknown as Window,
      gamepad: true,
    });

    manager.poll(); // baseline: pad already held
    keyTarget.dispatch('keydown', keyEvent('KeyW'));
    const frame = manager.poll();
    expect(frame.flapHeld).toBe(true);
    expect(frame.flapPressed).toBe(true); // fresh keyboard press edges too
  });
});