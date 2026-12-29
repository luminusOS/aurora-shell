import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import System from 'system';
import { EventEmitter } from 'resource:///org/gnome/shell/misc/signals.js';

import { EXTENSION_UUID, waitForIdle, waitForLayout } from './testUtils.js';

const COLLECTIONS = 10;
const { prototype: connection } = Gio.DBusConnection;
const DBUS_CALLS = [
  [Gio, 'bus_watch_name', 'bus_unwatch_name'],
  [connection, 'watch_name', 'unwatch_name'],
  [connection, 'own_name', 'unown_name'],
  [connection, 'signal_subscribe', 'signal_unsubscribe'],
];

/** Finds the line of the extension that calls this, if there is one. */
function findCaller() {
  const line = new Error().stack.split('\n').find((text) => text.includes(EXTENSION_UUID));
  return line?.split(`${EXTENSION_UUID}/`).at(-1);
}

function isConnected(object, id) {
  if (!(object instanceof GObject.Object)) return object.signalHandlerIsConnected(id);

  // Asking an object that is gone only prints a warning.
  const isGone = /DISPOSED|FINALIZED/u.test(GObject.Object.prototype.toString.call(object));
  return !isGone && GObject.signal_handler_is_connected(object, id);
}

/**
 * Records what the extension connects or adds from now on.
 *
 * The function it returns lists what is still there since the last time, on objects that something
 * else keeps alive.
 */
export function trackLeftovers() {
  const handlers = [];
  const subscriptions = new Map();
  const wrap = (target, name, record) => {
    const original = target[name];
    target[name] = function (...args) {
      const result = original.apply(this, args);
      const place = findCaller();
      if (place) record(this, result, args[0], place);
      return result;
    };
  };

  const addHandler = (object, id, signal, place) => {
    const text = `"${signal}" of ${object.constructor.name} in ${place}`;
    handlers.push({ reference: new WeakRef(object), id, text });
  };
  wrap(GObject.Object.prototype, 'connect', addHandler);
  wrap(GObject.Object.prototype, 'connect_after', addHandler);
  wrap(EventEmitter.prototype, 'connect', addHandler);
  for (const [target, add, remove] of DBUS_CALLS) {
    wrap(target, add, (_target, id, _name, place) =>
      subscriptions.set(`${add} ${id}`, `${add}() in ${place}`),
    );
    wrap(target, remove, (_target, _result, id) => subscriptions.delete(`${add} ${id}`));
  }

  return async () => {
    let connected = handlers.splice(0);
    // What refers to each other goes away one part at a time.
    for (let round = 0; round < COLLECTIONS && connected.length > 0; round++) {
      await waitForLayout();
      await waitForIdle();
      System.gc();
      connected = connected.filter(({ reference, id }) => {
        const object = reference.deref();
        return object && isConnected(object, id);
      });
    }
    const leftovers = [...connected.map(({ text }) => text), ...subscriptions.values()];
    subscriptions.clear();
    return [...leftovers, ...DND.dragMonitors.map(() => 'a drag monitor')];
  };
}
