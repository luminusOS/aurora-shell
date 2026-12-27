import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { overrideMethod } from '~/core/overrideMethod.ts';
import { Module } from '~/module.ts';
import { attachToQuickSettings } from '~/shared/quickSettings.ts';

const LOW_PERCENTAGE = 30;
/** The state of a battery that UPower gives while nothing charges it. */
const DISCHARGING = 2;

/**
 * Shows the percentage of a low battery in the panel, even if the user hides it otherwise.
 *
 * The setting of the user stays as it is, because a session that ends with the battery could not
 * change it back.
 */
export class LowBatteryPercentage extends Module {
  override enable(): void {
    attachToQuickSettings<any>(this.scope, 'SystemItem', ({ powerToggle }) => {
      const indicator = (Main.panel.statusArea.quickSettings as any)._system;
      this.scope.onDispose(() => indicator._sync());
      overrideMethod(
        this.scope,
        indicator,
        '_sync',
        (original) =>
          function () {
            original.call(this);
            const { State: state, Percentage: percentage } = powerToggle._proxy;
            if (state === DISCHARGING && Math.round(percentage) < LOW_PERCENTAGE)
              this._percentageLabel.show();
          },
      );
      indicator._sync();
    });
  }

  override disable(): void {
    this.scope.dispose();
  }
}
