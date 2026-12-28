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
