import GnomeDesktop from 'gi://GnomeDesktop';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Module } from '~/module.ts';

const LIGHT_KEYS = [
  'auto-theme-switcher-light-hours',
  'auto-theme-switcher-light-minutes',
] as const;
const DARK_KEYS = ['auto-theme-switcher-dark-hours', 'auto-theme-switcher-dark-minutes'] as const;

/**
 * Changes to the light and the dark style at set times. In between, the user can pick the other,
 * until the screen is locked: the Shell turns extensions off meanwhile.
 */
export class AutoThemeSwitcher extends Module {
  override enable(): void {
    const { settings } = this.context;
    const interfaceSettings = settings.getSchema('org.gnome.desktop.interface');
    let scheduled: string | null = null;

    const sync = () => {
      const scheme = this._isLightTime() ? 'prefer-light' : 'prefer-dark';
      if (scheme === scheduled) return;

      const isFirst = scheduled === null;
      scheduled = scheme;
      if (interfaceSettings.getString('color-scheme') === scheme) return;

      // The Dark Style toggle of the Shell fades in the same way.
      if (!isFirst) Main.layoutManager.screenTransition.run();
      interfaceSettings.setString('color-scheme', scheme);
    };

    // Unlike a timer, it also tells when the device wakes up and when the time zone changes.
    this.scope.connect(new GnomeDesktop.WallClock(), 'notify::clock', sync);
    for (const key of [...LIGHT_KEYS, ...DARK_KEYS])
      this.scope.connect(settings, `changed::${key}`, sync);
    sync();
  }

  override disable(): void {
    this.scope.dispose();
  }

  private _isLightTime(): boolean {
    const now = new Date();
    const current = now.getHours() * 60 + now.getMinutes();
    const light = this._getMinutes(LIGHT_KEYS);
    const dark = this._getMinutes(DARK_KEYS);
    return light < dark ? light <= current && current < dark : light <= current || current < dark;
  }

  private _getMinutes([hoursKey, minutesKey]: readonly [string, string]): number {
    const { settings } = this.context;
    return settings.getInt(hoursKey) * 60 + settings.getInt(minutesKey);
  }
}
