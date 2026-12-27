import type Clutter from 'gi://Clutter';
import type Shell from 'gi://Shell';
import type St from 'gi://St';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedTimeout } from '~/core/mainLoop.ts';

import { type DashAppItem, type DashApplicationController, isAppItem } from './dashApplications.ts';

const SPRING_LOAD_DELAY = 400;
const HOVER_STYLE_CLASS = 'aurora-drag-hover';

/** Raises an app's window when something is dragged over its icon for a while. */
export class DashSpringLoadCoordinator {
  private readonly _timer;
  private _item: DashAppItem | null = null;

  constructor(
    scope: LifecycleScope,
    private readonly _box: St.Widget,
    private readonly _applications: DashApplicationController,
  ) {
    this._timer = createManagedTimeout(scope);
    const monitor: DND.DragMonitor = { dragMotion: (event) => this._handleMotion(event) };
    DND.addDragMonitor(monitor);
    scope.onDispose(() => DND.removeDragMonitor(monitor));
    scope.connect(global.backend.get_dnd(), 'dnd-leave', () => this._setItem(null));
  }

  private _handleMotion({ source, targetActor }: DND.DragEvent): DND.DragMotionResult {
    this._setItem(source?.app ? null : this._findItem(targetActor));
    return DND.DragMotionResult.CONTINUE;
  }

  private _findItem(actor: Clutter.Actor | null): DashAppItem | null {
    while (actor && actor.get_parent() !== this._box) actor = actor.get_parent();
    return isAppItem(actor) ? actor : null;
  }

  private _setItem(item: DashAppItem | null): void {
    if (item === this._item) return;

    this._item?.remove_style_class_name(HOVER_STYLE_CLASS);
    this._timer.clear();
    this._item = item;
    if (!item) return;

    item.add_style_class_name(HOVER_STYLE_CLASS);
    this._timer.schedule(SPRING_LOAD_DELAY, () => this._activate(item.child.app));
  }

  private _activate(app: Shell.App): void {
    const [window] = this._applications.getWindows(app);
    if (window) Main.activateWindow(window);
  }
}
