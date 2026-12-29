import type Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { createManagedTimeout } from '~/core/mainLoop.ts';
import { createManagedLater } from '~/core/managedLater.ts';
import { AuroraDash } from '~/dock/dash.ts';
import { calculateDashPlacement } from '~/dock/dashLayout.ts';
import type { DockOptions } from '~/dock/dockOptions.ts';
import { DockVisibility } from '~/dock/dockVisibility.ts';
import { DockHotArea } from '~/dock/hotArea.ts';
import { DockIntellihide } from '~/dock/intellihide.ts';
import { DashMotion } from '~/dock/motion/dashMotion.ts';
import type { Rectangle } from '~/shared/geometry.ts';

/** How long a dock that was asked for waits for the pointer. */
const REVEAL_GRACE = 1500;

/** The dock of a monitor: its actors, their place and what keeps them on the screen. */
export class MonitorDock {
  readonly container: St.Bin;
  readonly dash: AuroraDash;
  readonly visibility: DockVisibility;
  readonly hotArea: DockHotArea | null = null;
  readonly intellihide: DockIntellihide | null = null;

  private readonly _revealGrace;
  private readonly _placement;
  private readonly _motion: DashMotion;
  private readonly _strut: St.Widget | null = null;

  constructor(
    private readonly _scope: LifecycleScope,
    readonly monitorIndex: number,
    readonly options: DockOptions,
  ) {
    const { mode, position } = options;
    this._revealGrace = createManagedTimeout(_scope);
    this._placement = createManagedLater(_scope);
    this.container = new St.Bin({ name: `aurora-dock-container-${monitorIndex}` });
    _scope.onDispose(() => this.container.destroy());
    // The Shell destroys it at the end of the session.
    this.container.connect('destroy', () => _scope.dispose());
    this.dash = new AuroraDash(_scope, monitorIndex, options);
    this.container.set_child(this.dash);
    Main.layoutManager.addChrome(this.container, { trackFullscreen: true });
    this.visibility = new DockVisibility(_scope, this.container, this.dash, position);
    this._motion = new DashMotion(this.dash, position);
    this._motion.setProfile(options.motionProfile);

    if (mode === 'always-show') this._strut = this._createStrut();
    else this.hotArea = this._createHotArea();
    this.refresh();
    if (mode === 'intellihide') this.intellihide = this._createIntellihide();

    const connect = _scope.connect.bind(_scope);
    connect(this.dash, 'queue-relayout', () => {
      if (!this._placement.active) this._placement.schedule(() => this._updatePlace());
    });
    connect(this.dash, 'notify::visible', () => this._syncHotArea());
    connect(global.display, 'workareas-changed', () => this.refresh());
    if (mode === 'always-show')
      connect(global.display, 'in-fullscreen-changed', () => this._sync());
    connect(Main.overview, 'showing', () => this._sync());
    connect(Main.overview, 'hidden', () => {
      this.intellihide?.refresh();
      this._sync();
    });
    this._sync();
  }

  destroy(): void {
    this._scope.dispose();
  }

  /** Shows the dock until the pointer has had time to reach it, and then while it is in use. */
  reveal(): void {
    logger.debug(`Monitor ${this.monitorIndex}: revealed`, { prefix: 'Dock' });
    this._revealGrace.schedule(REVEAL_GRACE, () => this._sync());
    this._sync();
  }

  /**
   * Goes below a menu that an application opened over the dock, until there is none.
   *
   * Those menus are windows, so the dock joins the windows in the meantime, where its glass cannot
   * blur them.
   */
  goBelow(menu: Meta.WindowActor | undefined): void {
    const sibling = menu || global.top_window_group;
    const parent = this.container.get_parent()!;
    const group = sibling.get_parent()!;
    if (parent === group) {
      if (menu) group.set_child_below_sibling(this.container, menu);
      return;
    }

    // This stops all animations inside the dock.
    parent.remove_child(this.container);
    group.insert_child_below(this.container, sibling);
    this.visibility.resume();
    this.dash.resumeAnimations();
  }

  /** Takes the options that do not need another dock. */
  applyOptions({ maxIconSize, motionProfile }: DockOptions): void {
    this.dash.setMaxIconSize(maxIconSize);
    this._motion.setProfile(motionProfile);
  }

  /** Follows its monitor and the applications, even while the dock is hidden. */
  refresh(): void {
    const area = this._getArea();
    this.dash.setMaxSize(area.width, area.height);
    // The Shell leaves this for when the dash shows, but intellihide needs its size before.
    this.dash._redisplay();
    this.hotArea?.setArea(area);
    this._updatePlace();
  }

  /** Whether the dock stays on the screen even if nobody uses it. */
  private get _isPinned(): boolean {
    if (this._revealGrace.active) return true;
    if (this.intellihide) return !this.intellihide.isBlocked;

    return (
      this.options.mode === 'always-show' &&
      !global.display.get_monitor_in_fullscreen(this.monitorIndex)
    );
  }

  private _sync(): void {
    if (Main.overview.visible) {
      if (this.options.showInOverview) this.visibility.show(false);
      else this.visibility.hide(false);
    } else if (this._isPinned) {
      this.visibility.show();
    } else {
      this.visibility.hideWhenUnused();
    }
    this._syncHotArea();
  }

  private _syncHotArea(): void {
    this.hotArea?.setEnabled(!this.dash.visible && !Main.overview.visible);
  }

  /** The work area, except that the edge is the one of the monitor for a dock that reserves it. */
  private _getArea(): Rectangle {
    const area = Main.layoutManager.getWorkAreaForMonitor(this.monitorIndex);
    if (!this._strut) return area;

    const monitor = Main.layoutManager.monitors[this.monitorIndex]!;
    return this.options.position === 'bottom'
      ? { x: area.x, width: area.width, y: monitor.y, height: monitor.height }
      : { x: monitor.x, width: monitor.width, y: area.y, height: area.height };
  }

  /** Puts the dock at its edge with the size that its items need, also for when it shows. */
  private _updatePlace(): Rectangle {
    if (!this.dash.mapped) ensureStyles(this.dash);
    const [, , width, height] = this.dash.get_preferred_size();
    const place = calculateDashPlacement(this._getArea(), width, height, this.options.position);
    this.container.set_position(place.x, place.y);
    this.container.set_size(place.width, place.height);
    this._updateStrut(place);
    this.intellihide?.setPlace(place);
    return place;
  }

  /**
   * Reserves the whole edge, as thick as the dock. Unlike the dock, it does not change with each
   * application, which would make the windows adapt every time.
   *
   * The Shell reads the strut before the layout, when constraints would not have placed it yet.
   */
  private _updateStrut(dock: Rectangle): void {
    if (!this._strut) return;

    const monitor = Main.layoutManager.monitors[this.monitorIndex]!;
    const isBottom = this.options.position === 'bottom';
    const { x, width } = isBottom ? monitor : dock;
    const { y, height } = isBottom ? dock : monitor;
    this._strut.set_position(x, y);
    this._strut.set_size(width, height);
  }

  private _createStrut(): St.Widget {
    const strut = new St.Widget({ name: `aurora-dock-strut-${this.monitorIndex}`, opacity: 0 });
    this._scope.onDispose(() => strut.destroy());
    // Drags look for their target among all actors, and it would hide the dock from them.
    Shell.util_set_hidden_from_pick(strut, true);
    Main.layoutManager.addChrome(strut, { affectsStruts: true });
    return strut;
  }

  private _createHotArea(): DockHotArea {
    const hotArea = new DockHotArea(this._scope, this.options.position, (source) =>
      this.dash.acceptsDrag(source),
    );
    this._scope.onDispose(() => hotArea.destroy());
    hotArea.connectObject('triggered', () => this.reveal(), this);
    Main.layoutManager.addChrome(hotArea, { trackFullscreen: true });
    return hotArea;
  }

  private _createIntellihide(): DockIntellihide {
    const intellihide = new DockIntellihide(this._scope, this.monitorIndex, this._updatePlace());
    this._scope.connect(intellihide, 'changed', () => {
      this._revealGrace.clear();
      this._sync();
    });
    return intellihide;
  }
}

/** Gives widgets their margins, which those that have never been on the screen still lack. */
function ensureStyles(widget: St.Widget): void {
  widget.ensure_style();
  for (const child of widget.get_children()) {
    if (child instanceof St.Widget) ensureStyles(child);
  }
}
