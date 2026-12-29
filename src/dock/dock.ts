import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedLater } from '~/core/managedLater.ts';
import { followSettings } from '~/core/settings.ts';
import { readDockOptions, type DockOptions } from '~/dock/dockOptions.ts';
import { MonitorDock } from '~/dock/monitorDock.ts';
import { getDockMonitorIndexes } from '~/dock/monitorTopology.ts';
import { reserveOverviewSpace } from '~/dock/overviewSpace.ts';
import { Module } from '~/module.ts';
import { rectanglesOverlap, type Rectangle } from '~/shared/geometry.ts';
import { watchWindows } from '~/shared/watchWindows.ts';
import { Material } from '~/theme/material/material.ts';

/** The settings that need other docks. */
const REBUILD_SETTINGS = [
  'dock-always-show',
  'dock-intellihide',
  'dock-show-in-overview',
  'dock-show-on-all-monitors',
  'dock-position',
  'dock-show-trash',
  'dock-show-external-storage',
  'dock-window-previews',
];
const LIVE_SETTINGS = ['dock-icon-size', 'dock-motion-enabled', 'dock-motion-profile'];

const APPLICATION_MENU_TYPES = [
  Meta.WindowType.DROPDOWN_MENU,
  Meta.WindowType.POPUP_MENU,
  Meta.WindowType.COMBO,
];

/** Replaces the dash of the overview with docks at an edge of the monitors. */
export class Dock extends Module {
  private readonly _rebuildLater = createManagedLater(this.scope);
  private readonly _restackLater = createManagedLater(this.scope);
  private readonly _docks = new Map<number, MonitorDock>();
  private _material!: Material;
  private _updateOverview!: () => void;

  override enable(): void {
    const { settings, signals } = this.context;
    this._material = new Material(this.scope, settings);
    this._updateOverview = reserveOverviewSpace(this.scope, () =>
      this._docks.get(Main.layoutManager.primaryIndex),
    );
    Main.overview.dash.hide();
    this.scope.onDispose(() => Main.overview.dash.show());

    this.scope.connect(Main.layoutManager, 'monitors-changed', () => this._syncMonitors());
    this.scope.connect(global.display, 'restacked', () => this._restack());
    watchWindows(this.scope, (window, windowScope) => {
      if (!APPLICATION_MENU_TYPES.includes(window.get_window_type())) return;

      for (const signal of ['position-changed', 'size-changed'])
        windowScope.connect(window, signal, () => this._restack());
    });
    for (const signal of ['showing', 'hidden'])
      this.scope.connect(Main.overview, signal, () => this._restack());
    this.scope.connect(signals, 'icons-woven', () => {
      for (const dock of this._docks.values()) dock.refresh();
    });

    // They exclude each other, and the last one to be turned on wins.
    this._turnOffWith('dock-always-show', 'dock-intellihide');
    this._turnOffWith('dock-intellihide', 'dock-always-show');
    for (const key of REBUILD_SETTINGS)
      this.scope.connect(settings, `changed::${key}`, () => this._queueRebuild());
    followSettings(this.scope, settings, LIVE_SETTINGS, () => {
      const options = readDockOptions(settings);
      for (const dock of this._docks.values()) dock.applyOptions(options);
    });
    this._syncMonitors();
  }

  override disable(): void {
    this.scope.dispose();
  }

  get docks(): MonitorDock[] {
    return [...this._docks.values()];
  }

  private _turnOffWith(key: string, other: string): void {
    const { settings } = this.context;
    followSettings(this.scope, settings, [key], () => {
      if (settings.getBoolean(key) && settings.getBoolean(other)) settings.setBoolean(other, false);
    });
  }

  /** Waits for the next frame, because several settings may change at once. */
  private _queueRebuild(): void {
    if (this._rebuildLater.active) return;

    this._rebuildLater.schedule(() => {
      for (const dock of this._docks.values()) dock.destroy();
      this._syncMonitors();
    });
  }

  /** Keeps the docks of the monitors that remain, so that those on the screen do not blink. */
  private _syncMonitors(): void {
    const options = readDockOptions(this.context.settings);
    const { monitors, primaryIndex } = Main.layoutManager;
    const indexes = getDockMonitorIndexes(
      monitors,
      primaryIndex,
      options.showOnAllMonitors,
      options.position,
    );

    for (const [index, dock] of this._docks) {
      if (indexes.includes(index)) dock.refresh();
      else dock.destroy();
    }
    for (const index of indexes) {
      if (!this._docks.has(index)) this._addDock(index, options);
    }

    this._restack();
    this._updateOverview();
  }

  private _addDock(monitorIndex: number, options: DockOptions): void {
    const scope = new LifecycleScope();
    this.scope.onDispose(() => scope.dispose());
    const dock = new MonitorDock(scope, monitorIndex, options);
    const { container, dash } = dock;
    this._docks.set(monitorIndex, dock);
    container.connect('destroy', () => this._docks.delete(monitorIndex));
    container.connect('notify::allocation', () => {
      this._updateOverview();
      this._restackLater.schedule(() => this._restack());
    });
    this._material.attach('dock', container, dash._background);
  }

  /** Keeps the docks above the windows, but below the menus of applications that reach them. */
  private _restack(): void {
    for (const dock of this._docks.values())
      dock.goBelow(Main.overview.visible ? undefined : findApplicationMenu(dock.container));
  }
}

/** Finds the lowest menu over a dock among the windows, which are listed from bottom to top. */
function findApplicationMenu(dock: Rectangle): Meta.WindowActor | undefined {
  return global
    .get_window_actors()
    .find(
      (actor) =>
        actor.get_parent() === global.window_group &&
        actor.meta_window !== null &&
        APPLICATION_MENU_TYPES.includes(actor.meta_window.get_window_type()) &&
        rectanglesOverlap(actor.meta_window.get_frame_rect(), dock),
    );
}
