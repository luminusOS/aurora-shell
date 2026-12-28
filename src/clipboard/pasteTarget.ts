import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { ManagedTimeout } from '~/core/mainLoop.ts';

/** How long an application takes to get its focus back. */
const FOCUS_DELAY_MS = 100;

/** The text field that has the focus now, to paste in it later. */
export class PasteTarget {
  private readonly _window = global.display.focus_window;
  private readonly _inputFocus = Main.inputMethod.currentFocus;

  paste(text: string, delay: ManagedTimeout): void {
    const window = this._window;
    if (!window || !this._inputFocus) return;

    window.activate(global.get_current_time());
    delay.schedule(FOCUS_DELAY_MS, () => {
      if (!window.has_focus()) return;

      Main.inputMethod.focus_in(this._inputFocus);
      Main.inputMethod.commit(text);
    });
  }
}
