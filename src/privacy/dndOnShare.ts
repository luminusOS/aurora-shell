import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Module } from '~/module.ts';

const SHOW_BANNERS_KEY = 'show-banners';

/** Turns notifications off while the screen is shared, unless they are off already. */
export class DndOnShare extends Module {
  override enable(): void {
    const { screenSharing: indicator } = Main.panel.statusArea;
    if (!indicator) return;

    const settings = this.context.settings.getSchema('org.gnome.desktop.notifications');
    let isMuted = false;
    const setMuted = (muted: boolean): void => {
      if (muted === isMuted || (muted && !settings.getBoolean(SHOW_BANNERS_KEY))) return;

      isMuted = muted;
      settings.setBoolean(SHOW_BANNERS_KEY, !muted);
    };
    this.scope.onDispose(() => setMuted(false));
    this.scope.connect(indicator, 'notify::visible', () => setMuted(indicator.visible));
    setMuted(indicator.visible);
  }

  override disable(): void {
    this.scope.dispose();
  }
}
