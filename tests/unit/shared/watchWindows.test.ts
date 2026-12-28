import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { watchWindows } from '~/shared/watchWindows.ts';

class FakeEmitter {
  private _handlers = new Map<number, { signal: string; callback: (...args: any[]) => void }>();
  private _nextId = 1;

  get handlerCount(): number {
    return this._handlers.size;
  }

  connect(signal: string, callback: (...args: any[]) => void): number {
    this._handlers.set(this._nextId, { signal, callback });
    return this._nextId++;
  }

  disconnect(id: number): void {
    assert.equal(this._handlers.delete(id), true, 'disconnected an unknown handler');
  }

  emit(signal: string, ...args: any[]): void {
    for (const [id, handler] of [...this._handlers])
      if (this._handlers.has(id) && handler.signal === signal) handler.callback(this, ...args);
  }
}

class FakeWindow extends FakeEmitter {
  constructor(private readonly _overrideRedirect = false) {
    super();
  }

  is_override_redirect(): boolean {
    return this._overrideRedirect;
  }
}

function watchFakeWindows(windows: FakeWindow[]) {
  const display = Object.assign(new FakeEmitter(), { list_all_windows: () => windows });
  (globalThis as any).global = { display };

  const scope = new LifecycleScope();
  const events: string[] = [];
  let count = 0;
  watchWindows(scope, (window, windowScope) => {
    const name = `window ${count++}`;
    events.push(name);
    windowScope.connect(window, 'position-changed', () => events.push(`${name} moved`));
    windowScope.connect(window, 'unmanaged', () => events.push(`${name} closed`));
  });
  return { display, scope, events };
}

afterEach(() => {
  delete (globalThis as any).global;
});

test('watches the open windows and the ones created later', () => {
  const open = new FakeWindow();
  const created = new FakeWindow();
  const { display, events } = watchFakeWindows([open]);

  display.emit('window-created', created);
  created.emit('position-changed');
  open.emit('position-changed');

  assert.deepEqual(events, ['window 0', 'window 1', 'window 1 moved', 'window 0 moved']);
});

test('ignores the windows that the compositor does not manage', () => {
  const { display, events } = watchFakeWindows([new FakeWindow(true)]);

  display.emit('window-created', new FakeWindow(true));

  assert.deepEqual(events, []);
});

test('releases a window after telling that it closed', () => {
  const window = new FakeWindow();
  const { events } = watchFakeWindows([window]);

  window.emit('unmanaged');

  assert.deepEqual(events, ['window 0', 'window 0 closed']);
  assert.equal(window.handlerCount, 0);
});

test('releases every window when the owner is disposed', () => {
  const closed = new FakeWindow();
  const open = new FakeWindow();
  const { display, scope } = watchFakeWindows([closed, open]);
  closed.emit('unmanaged');

  scope.dispose();

  assert.equal(open.handlerCount, 0);
  assert.equal(display.handlerCount, 0);
});
