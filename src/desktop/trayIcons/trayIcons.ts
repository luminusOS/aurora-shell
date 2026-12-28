import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import type { SettingsManager } from '~/core/settings.ts';
import { BackgroundApps } from '~/desktop/trayIcons/backgroundApps.ts';
import { SniWatcher } from '~/desktop/trayIcons/sniWatcher.ts';
import { TrayContainer } from '~/desktop/trayIcons/trayContainer.ts';
import { Module } from '~/module.ts';
import { attachToQuickSettings } from '~/shared/quickSettings.ts';
import { destroyPanelButton } from '~/shared/ui/panelButton.ts';

const HIDE_IN_QUICK_SETTINGS_KEY = 'tray-icons-hide-bg-quick-settings';

export class TrayIcons extends Module {
  override enable(): void {
    const { settings } = this.context;
    const tray = new TrayContainer(settings);
    this.scope.onDispose(() => destroyPanelButton(tray));
    Main.panel.addToStatusArea('aurora-tray-icons', tray, 0, 'right');

    const watcher = new SniWatcher(this.scope, tray, () => backgroundApps.sync());
    const backgroundApps = new BackgroundApps(this.scope, tray, settings, watcher);
    syncQuickSettings(this.scope, settings);
  }

  override disable(): void {
    this.scope.dispose();
  }
}

/** Hides the background apps from Quick Settings, if that is what the user wants. */
function syncQuickSettings(scope: LifecycleScope, settings: SettingsManager): void {
  attachToQuickSettings<any>(scope, 'BackgroundAppsToggle', (toggle) => {
    const hide = () => {
      if (settings.getBoolean(HIDE_IN_QUICK_SETTINGS_KEY)) toggle.visible = false;
    };

    // Teardowns run in reverse, so by then nothing hides it again.
    scope.onDispose(() => toggle._syncVisibility());
    scope.connect(toggle, 'notify::visible', hide);
    scope.connect(settings, `changed::${HIDE_IN_QUICK_SETTINGS_KEY}`, () => {
      toggle._syncVisibility();
      hide();
    });
    hide();
  });
}
