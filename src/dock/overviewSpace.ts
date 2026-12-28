import type Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { ControlsState } from 'resource:///org/gnome/shell/ui/overviewControls.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { overrideMethod } from '~/core/overrideMethod.ts';
import type { MonitorDock } from '~/dock/monitorDock.ts';

/**
 * Keeps the windows and applications of the overview clear of the dock on its monitor.
 *
 * Returns a function that updates the overview when the dock changes.
 */
export function reserveOverviewSpace(
  scope: LifecycleScope,
  getDock: () => MonitorDock | undefined,
): () => void {
  const layout = Main.overview._overview.controls.layout_manager as Clutter.LayoutManager;
  const override = (method: string, needsSpace: (state: ControlsState) => boolean): void =>
    overrideMethod(
      scope,
      layout,
      method,
      (original) =>
        function (state: ControlsState, ...args) {
          const box: Clutter.ActorBox = original.call(this, state, ...args);
          const dock = getDock();
          if (dock?.options.showInOverview && needsSpace(state)) cutDockOff(box, dock);
          return box;
        },
    );
  override('_computeWorkspacesBoxForState', (state) => state !== ControlsState.HIDDEN);
  override('_getAppDisplayBoxForState', (state) => state === ControlsState.APP_GRID);
  return () => layout.layout_changed();
}

/** The box is relative to the monitor, and it may be anywhere on it. */
function cutDockOff(box: Clutter.ActorBox, { container, options }: MonitorDock): void {
  const { x: left, y: top } = Main.layoutManager.primaryMonitor!;
  switch (options.position) {
    case 'bottom':
      box.y2 = Math.max(box.y1, Math.min(box.y2, container.y - top));
      break;
    case 'left':
      box.x1 = Math.min(box.x2, Math.max(box.x1, container.x + container.width - left));
      break;
    case 'right':
      box.x2 = Math.max(box.x1, Math.min(box.x2, container.x - left));
      break;
  }
}
