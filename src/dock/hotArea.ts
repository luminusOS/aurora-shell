import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedTimeout } from '~/core/mainLoop.ts';
import type { DockPosition } from '~/dock/dockOptions.ts';
import type { Rectangle } from '~/shared/geometry.ts';

const DWELL_DELAY = 250;
const DRAG_DWELL_DELAY = 800;
const THICKNESS = 1;
const BUTTONS_MASK =
  Clutter.ModifierType.BUTTON1_MASK |
  Clutter.ModifierType.BUTTON2_MASK |
  Clutter.ModifierType.BUTTON3_MASK |
  Clutter.ModifierType.BUTTON4_MASK |
  Clutter.ModifierType.BUTTON5_MASK;

/**
 * Strip along a screen edge that asks for the dock when the pointer rests on it, or when something
 * that the dock takes is held there.
 *
 * Only arriving at the edge starts the wait of the pointer. Whatever interrupts it, such as
 * scrolling or dropping a window, therefore holds until it leaves the edge and comes back.
 */
export class DockHotArea extends St.Widget {
  static {
    GObject.registerClass({ Signals: { triggered: {} } }, this);
  }

  declare emit: GObject.SignalMethods<
    this,
    St.Widget['$signals'] & { triggered: () => void }
  >['emit'];

  private readonly _dwell;
  private readonly _dragDwell;
  /** Unset while a pointer that did not arrive by itself remains on the edge. */
  private _armed = true;

  constructor(
    scope: LifecycleScope,
    private readonly _position: DockPosition,
    private readonly _acceptsDrag: (source: unknown) => boolean,
  ) {
    super({ name: 'aurora-dock-hot-area', reactive: true });
    scope.onDispose(() => this.destroy());

    this._dwell = createManagedTimeout(scope);
    this._dragDwell = createManagedTimeout(scope);

    const motionController = new Clutter.MotionController();
    motionController.connect('enter', () => this._onEnter());
    motionController.connect('leave', () => {
      this._dwell.clear();
      this._armed = true;
    });
    this.add_action(motionController);

    const scrollController = new Clutter.ScrollController({
      flags:
        Clutter.ScrollControllerFlags.SCROLL_HORIZONTAL |
        Clutter.ScrollControllerFlags.SCROLL_VERTICAL,
    });
    scrollController.connect('scroll', () => this._dwell.clear());
    this.add_action(scrollController);

    const dragMonitor: DND.DragMonitor = {
      dragMotion: ({ source, x, y }) => {
        this._onDragMotion(source, x, y);
        return DND.DragMotionResult.CONTINUE;
      },
    };
    DND.addDragMonitor(dragMonitor);
    scope.onDispose(() => DND.removeDragMonitor(dragMonitor));

    // What was dropped or no longer covers the edge leaves the pointer there.
    const requireArrival = (): void => this._requireArrival();
    global.display.connectObject('grab-op-end', requireArrival, this);
    global.display.connectObject('in-fullscreen-changed', requireArrival, this);
    Main.overview.connectObject('item-drag-end', requireArrival, this);
    Main.xdndHandler.connectObject('drag-end', requireArrival, this);
  }

  /** Moves the strip to its edge of an area, maybe to where the pointer already is. */
  setArea({ x, y, width, height }: Rectangle): void {
    switch (this._position) {
      case 'bottom':
        this.set_position(x, y + height - THICKNESS);
        this.set_size(width, THICKNESS);
        break;
      case 'left':
        this.set_position(x, y);
        this.set_size(THICKNESS, height);
        break;
      case 'right':
        this.set_position(x + width - THICKNESS, y);
        this.set_size(THICKNESS, height);
        break;
    }
    this._requireArrival();
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.reactive) return;

    this.reactive = enabled;
    this._requireArrival();
  }

  private _onEnter(): void {
    const [, , modifiers] = global.get_pointer();
    if (!this._armed || modifiers & BUTTONS_MASK) return;

    this._dwell.schedule(DWELL_DELAY, () => this.emit('triggered'));
  }

  private _requireArrival(): void {
    const [x, y] = global.get_pointer();
    this._dwell.clear();
    this._dragDwell.clear();
    this._armed = !this._contains(x, y);
  }

  private _onDragMotion(source: unknown, x: number, y: number): void {
    const isHeld = this.reactive && this._contains(x, y) && this._acceptsDrag(source);
    if (!isHeld) this._dragDwell.clear();
    else if (!this._dragDwell.active)
      this._dragDwell.schedule(DRAG_DWELL_DELAY, () => this.emit('triggered'));
  }

  private _contains(x: number, y: number): boolean {
    return x >= this.x && x <= this.x + this.width && y >= this.y && y <= this.y + this.height;
  }
}
