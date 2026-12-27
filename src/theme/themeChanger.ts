import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { QuickToggle } from 'resource:///org/gnome/shell/ui/quickSettings.js';

import { overrideMethod } from '~/core/overrideMethod.ts';
import { Module } from '~/module.ts';
import { attachToQuickSettings } from '~/shared/quickSettings.ts';

const SCHEME_KEY = 'color-scheme';

/**
 * Makes the Shell light when the Dark Style toggle turns the dark style off. The toggle goes back
 * to the default color scheme, in which only the applications are light.
 */
export class ThemeChanger extends Module {
  override enable(): void {
    const settings = this.context.settings.getSchema('org.gnome.desktop.interface');
    this.scope.connect(settings, `changed::${SCHEME_KEY}`, () => {
      if (settings.getString(SCHEME_KEY) === 'default')
        settings.setString(SCHEME_KEY, 'prefer-light');
    });

    // Going through the default scheme would leave the Shell out of the fade between the styles.
    attachToQuickSettings(this.scope, 'DarkModeToggle', (toggle: QuickToggle) => {
      overrideMethod(this.scope, toggle, '_toggleMode', () => () => {
        Main.layoutManager.screenTransition.run();
        settings.setString(SCHEME_KEY, toggle.checked ? 'prefer-light' : 'prefer-dark');
      });
    });
  }

  override disable(): void {
    this.scope.dispose();
  }
}
