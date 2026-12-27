import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { LifecycleScope } from '~/core/lifecycleScope.ts';

/**
 * Passes the Quick Settings item of a class to `attach`, as soon as there is one. The Shell adds
 * its items some time after it creates the panel.
 */
export function attachToQuickSettings<Item>(
  scope: LifecycleScope,
  className: string,
  attach: (item: Item) => void,
): void {
  const grid = (Main.panel.statusArea.quickSettings as any).menu._grid;
  const isWanted = (item: any) => item.constructor.name === className;

  const item = grid.get_children().find(isWanted);
  if (item) {
    attach(item);
    return;
  }

  const watch = new LifecycleScope();
  scope.onDispose(() => watch.dispose());
  watch.connect(grid, 'child-added', (_grid: unknown, child: any) => {
    if (!isWanted(child)) return;

    watch.dispose();
    attach(child);
  });
}

export function getQuickSettingsGrid(): any | null {
  const quickSettings = Main.panel.statusArea.quickSettings;
  if (!quickSettings) return null;

  const menu = quickSettings.menu;
  if (!menu) return null;

  const grid = menu._grid;
  if (!grid) return null;

  return grid;
}

/**
 * Locates a Quick Settings widget now, or waits for it to appear in the grid.
 *
 * Quick Settings widgets (toggles, sliders) may not be present yet when a module
 * enables during shell startup. This finds the widget immediately when possible,
 * otherwise watches the grid's `child-added` until `find` succeeds.
 *
 * Returns a cleanup function to cancel a pending watcher (no-op once attached),
 * or `null` when the grid itself is unavailable so the caller can report it.
 */
export function waitForQuickSettings<T>(
  find: () => T | null,
  onAttach: (widget: T) => void,
): (() => void) | null {
  const existing = find();
  if (existing) {
    onAttach(existing);
    return () => {};
  }

  const grid = getQuickSettingsGrid();
  if (!grid) return null;

  let childAddedId = grid.connect('child-added', () => {
    const widget = find();
    if (!widget) return;
    grid.disconnect(childAddedId);
    childAddedId = 0;
    onAttach(widget);
  });

  return () => {
    if (childAddedId) {
      grid.disconnect(childAddedId);
      childAddedId = 0;
    }
  };
}
