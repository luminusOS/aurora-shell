import type Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Module } from '~/module.ts';

/** Raises the windows that the Shell would only announce with a notification. */
export class FocusLaunchedWindows extends Module {
  override enable(): void {
    this.scope.connect(
      global.display,
      'window-demands-attention',
      (_display: Meta.Display, window: Meta.Window) => Main.activateWindow(window),
    );
  }

  override disable(): void {
    this.scope.dispose();
  }
}
