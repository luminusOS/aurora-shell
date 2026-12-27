import type Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { overrideMethod } from '~/core/overrideMethod.ts';

/**
 * Makes the Shell treat each window in `windowApps` as a window of the application it maps to.
 *
 * Returns the application that the Shell itself associates with a window.
 */
export function installIconWeavePatches(
  scope: LifecycleScope,
  windowApps: ReadonlyMap<Meta.Window, Shell.App>,
): (window: Meta.Window) => Shell.App | null {
  const tracker = Shell.WindowTracker.get_default();
  const getNativeApp = Shell.WindowTracker.prototype.get_window_app;

  // The Shell may hold two objects for an application that was updated while running.
  const getWovenWindows = (app: Shell.App) =>
    [...windowApps]
      .filter(([, wovenApp]) => wovenApp.get_id() === app.get_id())
      .map(([window]) => window);

  overrideMethod(
    scope,
    Shell.WindowTracker.prototype,
    'get_window_app',
    (original) =>
      function (window: Meta.Window) {
        return windowApps.get(window) || original.call(this, window);
      },
  );

  overrideMethod(
    scope,
    Shell.App.prototype,
    'get_windows',
    (original) =>
      function () {
        const wovenWindows = getWovenWindows(this);
        const windows = original
          .call(this)
          .filter(
            (window: Meta.Window) => !windowApps.has(window) || wovenWindows.includes(window),
          );
        return [...new Set([...windows, ...wovenWindows])];
      },
  );

  overrideMethod(
    scope,
    Shell.App.prototype,
    'get_state',
    (original) =>
      function () {
        const state = original.call(this);
        if (state !== Shell.AppState.STOPPED || getWovenWindows(this).length === 0) return state;

        return Shell.AppState.RUNNING;
      },
  );

  overrideMethod(
    scope,
    Shell.App.prototype,
    'activate',
    (original) =>
      function () {
        const windows = getWovenWindows(this);
        if (windows.length === 0) return original.call(this);

        const latest = windows.reduce((best, window) =>
          window.get_user_time() > best.get_user_time() ? window : best,
        );
        latest.activate(global.get_current_time());
      },
  );

  overrideMethod(
    scope,
    Shell.AppSystem.prototype,
    'get_running',
    (original) =>
      function () {
        const running: Shell.App[] = original.call(this);
        const ids = new Set(running.map((app) => app.get_id()));
        for (const app of windowApps.values()) {
          if (!ids.has(app.get_id())) running.push(app);
          ids.add(app.get_id());
        }
        return running;
      },
  );

  return (window) => getNativeApp.call(tracker, window);
}
