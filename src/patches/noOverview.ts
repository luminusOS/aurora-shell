import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Module } from '~/module.ts';

/** Starts the session on the desktop, by hiding the overview from the startup animation. */
export class NoOverview extends Module {
  override enable(): void {
    if (!Main.layoutManager._startingUp) return;

    const restore = (): void => {
      Main.sessionMode.hasOverview = true;
    };
    Main.sessionMode.hasOverview = false;
    this.scope.onDispose(restore);
    this.scope.connect(Main.layoutManager, 'startup-complete', () => {
      restore();
      Main.overview.hide();
    });
  }

  override disable(): void {
    this.scope.dispose();
  }
}
