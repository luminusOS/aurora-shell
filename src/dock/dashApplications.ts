import Clutter from 'gi://Clutter';
import type Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import { DashIcon, DashItemContainer } from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { WindowCycle } from './windowCycle.ts';

export type DashAppItem = DashItemContainer & { child: DashIcon };

export function isAppItem(actor: Clutter.Actor | null): actor is DashAppItem {
  return actor instanceof DashItemContainer && actor.child instanceof DashIcon;
}

/** Scopes a dock to the active workspace and, when given one, to a single monitor. */
export class DashApplicationController {
  constructor(private readonly _monitorIndex: number | null) {}

  isWindowRelevant(window: Meta.Window): boolean {
    return (
      !window.is_skip_taskbar() &&
      window.get_workspace() === global.workspace_manager.get_active_workspace() &&
      (this._monitorIndex === null || window.get_monitor() === this._monitorIndex)
    );
  }

  getWindows(app: Shell.App): Meta.Window[] {
    return app.get_windows().filter((window) => this.isWindowRelevant(window));
  }

  /** Lists the apps with a window in scope, in the order each app opened its first window. */
  getRunning(): Shell.App[] {
    const openedAt = (app: Shell.App): number =>
      Math.min(...app.get_windows().map((window) => window.get_stable_sequence()));

    return Shell.AppSystem.get_default()
      .get_running()
      .filter((app) => this.getWindows(app).length > 0)
      .sort((a, b) => openedAt(a) - openedAt(b));
  }

  /** Makes clicks act on the windows in scope, cycling through them once the app has focus. */
  installActivation(appIcon: DashIcon): void {
    const { app } = appIcon;
    const activate = appIcon.activate.bind(appIcon);
    const cycle = new WindowCycle<Meta.Window>();

    appIcon.activate = (button) => {
      const event = Clutter.get_current_event();
      const isCtrlPressed = event && event.get_state() & Clutter.ModifierType.CONTROL_MASK;
      if (button === Clutter.BUTTON_MIDDLE || isCtrlPressed) {
        activate(button);
        return;
      }

      const window = cycle.next(this.getWindows(app), global.display.focus_window);
      if (window) Main.activateWindow(window);
      else if (app.state === Shell.AppState.RUNNING) app.open_new_window(-1);
      else activate(button);
    };
  }
}
