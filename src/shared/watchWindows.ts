import type Meta from 'gi://Meta';

import { LifecycleScope } from '~/core/lifecycleScope.ts';

/**
 * Calls `watch` for every open window, and for each new one, until `scope` is disposed.
 *
 * The scope that it receives ends when the window closes. `connectObject` would instead keep every
 * closed window in memory, because the Shell only forgets an emitter that has a `destroy` signal.
 */
export function watchWindows(
  scope: LifecycleScope,
  watch: (window: Meta.Window, windowScope: LifecycleScope) => void,
): void {
  const windowScopes = new Set<LifecycleScope>();

  const addWindow = (window: Meta.Window) => {
    if (window.is_override_redirect()) return;

    const windowScope = new LifecycleScope();
    windowScopes.add(windowScope);
    watch(window, windowScope);
    // Connected last, so that the handlers of `watch` still learn that the window closed.
    windowScope.connect(window, 'unmanaged', () => {
      windowScopes.delete(windowScope);
      windowScope.dispose();
    });
  };

  scope.connect(global.display, 'window-created', (_display: Meta.Display, window: Meta.Window) =>
    addWindow(window),
  );
  scope.onDispose(() => {
    for (const windowScope of windowScopes) windowScope.dispose();
  });
  for (const window of global.display.list_all_windows()) addWindow(window);
}
