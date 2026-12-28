import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { QuickSlider } from 'resource:///org/gnome/shell/ui/quickSettings.js';

import { Module } from '~/module.ts';
import { attachToQuickSettings } from '~/shared/quickSettings.ts';

import { CombinedBrightnessItem } from './brightnessItem.ts';
import { exportCalibrationTargets } from './calibrationService.ts';
import { ExternalDisplays } from './externalDisplays.ts';

const QUICK_SETTINGS_COLUMNS = 2;

export class ExternalBrightness extends Module {
  override enable(): void {
    const displays = new ExternalDisplays(this.scope, this.context.settings);
    exportCalibrationTargets(this.scope, displays);
    attachToQuickSettings(this.scope, 'BrightnessItem', (nativeItem: QuickSlider) => {
      const item = new CombinedBrightnessItem(displays, nativeItem);
      const { menu } = Main.panel.statusArea.quickSettings!;
      menu.insertItemBefore(item, nativeItem, QUICK_SETTINGS_COLUMNS);
      this.scope.onDispose(() => item.destroy());
    });
  }

  override disable(): void {
    this.scope.dispose();
  }
}
