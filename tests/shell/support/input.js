import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import { waitForCondition, waitForFrame, waitForLayout, waitForTiming } from './testUtils.js';

/** The center of an actor, unless the pointer cannot reach it there. */
export function getReachableCenter(actor) {
  const { x, y } = actor.get_transformed_extents().get_center();
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  const reached = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
  return reached && actor.contains(reached) ? [x, y] : null;
}

function waitUntilReachable(actor) {
  return waitForFrame(() => getReachableCenter(actor), `the pointer to be able to reach ${actor}`);
}

/** A pointer and a keyboard, whose events go through mutter as those of real devices do. */
export function createInput() {
  const seat = global.stage.context.get_backend().get_default_seat();
  const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
  const tracker = global.backend.get_cursor_tracker();

  const setKey = (keyval, state) =>
    keyboard.notify_keyval(GLib.get_monotonic_time(), keyval, Clutter.KeyState[state]);
  const setButton = (state, button = Clutter.BUTTON_PRIMARY) =>
    pointer.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState[state]);
  const moveTo = async ([x, y]) => {
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    await waitForCondition({
      evaluate: () => {
        const [position] = tracker.get_pointer();
        return position && Math.abs(position.x - x) < 1 && Math.abs(position.y - y) < 1;
      },
      signals: [[tracker, 'position-invalidated']],
      description: `the pointer to reach ${x},${y}`,
    });
    await Scripting.waitLeisure();
  };

  const hover = async (actor) => moveTo(await waitUntilReachable(actor));

  /** Mutter only queues the events that arrive, and the next frame handles them. */
  const waitUntilHandled = async () => {
    await waitForTiming(100, 'grace for the input thread');
    await waitForLayout();
  };

  return {
    pointer,
    moveTo,
    hover,
    setButton,
    setKey,
    /** Presses on something and waits until the next motion drags it. */
    async pickUp(actor) {
      await hover(actor);
      setButton('PRESSED');
      await waitForTiming(300, 'delay before a press becomes a drag');
    },
    async click(actor, button = Clutter.BUTTON_PRIMARY) {
      await hover(actor);
      setButton('PRESSED', button);
      setButton('RELEASED', button);
      await waitUntilHandled();
    },
    async press(keyval, modifier = null) {
      if (modifier) setKey(modifier, 'PRESSED');
      setKey(keyval, 'PRESSED');
      setKey(keyval, 'RELEASED');
      if (modifier) setKey(modifier, 'RELEASED');
      await waitUntilHandled();
    },
  };
}
