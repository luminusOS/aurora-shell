import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';

import { BackgroundManager } from 'resource:///org/gnome/shell/ui/background.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import type { MaterialLook } from '~/theme/material/materialSpec.internal.ts';

/** Makes the fainter texts of the overview stronger. */
const BLURRED_CLASS = 'aurora-blurred';

/**
 * Shows the wallpaper through the overview, blurred like the one of the lock screen.
 *
 * The Shell hides the windows and the wallpaper below the overview, so there is nothing to copy.
 */
export class OverviewBlur {
  private _scope: LifecycleScope | null = null;

  setLook(look: MaterialLook | null): void {
    this._scope?.dispose();
    this._scope = look && new LifecycleScope();
    if (look && this._scope) showWallpapers(this._scope, look);
  }
}

function showWallpapers(scope: LifecycleScope, { radius, tintOpacity }: MaterialLook): void {
  const { overviewGroup } = Main.layoutManager;
  const theme = St.ThemeContext.get_for_stage(global.stage);
  // The overview paints its own color below them, which shows through as the tint.
  const wallpapers = new Clutter.Actor({
    name: 'aurora-overview-blur',
    opacity: 255 * (1 - tintOpacity),
  });
  let managers: BackgroundManager[] = [];

  const clear = (): void => {
    for (const manager of managers) manager.destroy();
    wallpapers.destroy_all_children();
  };
  const update = (): void => {
    clear();
    managers = Main.layoutManager.monitors.map(({ index, x, y, width, height }) => {
      const effect = new Shell.BlurEffect({ radius: radius * theme.scale_factor });
      const container = new St.Widget({ x, y, width, height, effect });
      wallpapers.add_child(container);
      return new BackgroundManager({ container, monitorIndex: index, controlPosition: false });
    });
  };

  scope.onDispose(() => {
    clear();
    wallpapers.destroy();
    overviewGroup.remove_style_class_name(BLURRED_CLASS);
  });
  update();
  scope.connect(Main.layoutManager, 'monitors-changed', update);
  scope.connect(theme, 'notify::scale-factor', update);
  overviewGroup.insert_child_at_index(wallpapers, 0);
  overviewGroup.add_style_class_name(BLURRED_CLASS);
}
