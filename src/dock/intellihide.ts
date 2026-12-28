import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedTimeout } from '~/core/mainLoop.ts';
import { createManagedLater } from '~/core/managedLater.ts';
import { isDockBlocked, type DockWindow } from '~/dock/intellihideState.ts';
import { rectanglesEqual, type Rectangle } from '~/shared/geometry.ts';
import { watchWindows } from '~/shared/watchWindows.ts';

/**
 * Windows being created, placed or moved between monitors go through frames that they do not keep.
 * The dock would blink if it followed each of them.
 */
const SETTLE_DELAY = 150;

const BLOCKING_WINDOW_TYPES: Meta.WindowType[] = [
  Meta.WindowType.NORMAL,
  Meta.WindowType.DOCK,
  Meta.WindowType.DIALOG,
  Meta.WindowType.MODAL_DIALOG,
  Meta.WindowType.TOOLBAR,
  Meta.WindowType.MENU,
  Meta.WindowType.UTILITY,
  Meta.WindowType.SPLASHSCREEN,
];

const WINDOW_SIGNALS = [
  'position-changed',
  'size-changed',
  'workspace-changed',
  'notify::fullscreen',
  'notify::minimized',
];

/** Follows whether a window covers the place of the dock on one monitor. */
export class DockIntellihide extends GObject.Object {
  static {
    GObject.registerClass({ Signals: { changed: {} } }, this);
  }

  /** `changed` also tells that the focus went to another window while the dock is blocked. */
  declare emit: GObject.SignalMethods<
    this,
    GObject.Object['$signals'] & { changed: () => void }
  >['emit'];

  private readonly _check;
  private readonly _settle;
  /** Until the windows are known, a dock that shows would blink over a maximized one. */
  private _isBlocked = true;
  /** The focused window when the dock was last found blocked. */
  private _blockedFocus: Meta.Window | null = null;

  constructor(
    scope: LifecycleScope,
    private readonly _monitorIndex: number,
    private _place: Rectangle,
  ) {
    super();

    this._check = createManagedLater(scope);
    this._settle = createManagedTimeout(scope);

    const { display, workspace_manager: workspaceManager } = global;
    const queueCheck = (): void => this._queueCheck();
    scope.connect(display, 'restacked', queueCheck);
    scope.connect(display, 'notify::focus-window', queueCheck);
    scope.connect(display, 'in-fullscreen-changed', queueCheck);
    scope.connect(workspaceManager, 'active-workspace-changed', queueCheck);
    scope.connect(Main.layoutManager, 'monitors-changed', queueCheck);
    scope.connect(Main.keyboard, 'visibility-changed', queueCheck);
    watchWindows(scope, (window, windowScope) => {
      for (const signal of WINDOW_SIGNALS) windowScope.connect(window, signal, queueCheck);
    });
    this._queueCheck();
  }

  get isBlocked(): boolean {
    return this._isBlocked;
  }

  /** Follows the place that the dock takes when it shows. */
  setPlace(place: Rectangle): void {
    if (rectanglesEqual(place, this._place)) return;

    this._place = place;
    this._queueCheck();
  }

  /** Checks the windows right away, for when they come back all at once. */
  refresh(): void {
    this._checkWindows(true);
  }

  private _queueCheck(): void {
    if (!this._check.active) this._check.schedule(() => this._checkWindows());
  }

  private _checkWindows(immediately = false): void {
    if (Main.overview.visible) return;

    const isBlocked = Main.keyboard.visible || this._isCovered();
    if (isBlocked !== this._isBlocked) {
      if (immediately) this._commit(isBlocked);
      else if (!this._settle.active)
        this._settle.schedule(SETTLE_DELAY, () => this._commit(isBlocked));
      return;
    }

    this._settle.clear();
    if (isBlocked && global.display.focus_window !== this._blockedFocus) this._commit(true);
  }

  private _commit(isBlocked: boolean): void {
    this._settle.clear();
    this._isBlocked = isBlocked;
    this._blockedFocus = global.display.focus_window;
    this.emit('changed');
  }

  private _isCovered(): boolean {
    const isFullscreen = global.display.get_monitor_in_fullscreen(this._monitorIndex);
    return isDockBlocked(this._listWindows(), this._place, isFullscreen);
  }

  /**
   * Lists the windows on the monitor from bottom to top. Those not placed yet are left out, since
   * their empty frame intersects nothing.
   */
  private _listWindows(): DockWindow[] {
    const { display, workspace_manager: workspaceManager } = global;
    const monitor = display.get_monitor_geometry(this._monitorIndex);
    const windows = workspaceManager.get_active_workspace().list_windows().filter(canBlockDock);

    return display
      .sort_windows_by_stacking(windows)
      .map((window) => ({
        frame: window.get_frame_rect(),
        focused: window.has_focus(),
        fullscreen: window.is_fullscreen(),
      }))
      .filter(({ frame }) => frame.intersect(monitor)[0]);
  }
}

function canBlockDock(window: Meta.Window): boolean {
  return (
    window.showing_on_its_workspace() && BLOCKING_WINDOW_TYPES.includes(window.get_window_type())
  );
}
