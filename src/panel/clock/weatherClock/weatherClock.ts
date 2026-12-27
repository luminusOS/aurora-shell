import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Module } from '~/module.ts';
import { watchMinutes } from '~/shared/minutes.ts';

import { WeatherPill } from './weatherPill.ts';

const MINUTE_MS = 60_000;
const REFRESH_MS = 10 * MINUTE_MS;
const STALE_MS = 30 * MINUTE_MS;

/** Shows the weather of the calendar menu beside the clock and keeps it up to date. */
export class WeatherClock extends Module {
  override enable(): void {
    const client = Main.panel.statusArea.dateMenu?._weatherItem?._weatherClient;
    if (!client) return;

    const pill = new WeatherPill(this.scope, this.context.settings);
    const network = Gio.NetworkMonitor.get_default();
    let updatedAt = 0;
    let refreshAt = 0;
    let retryMs = MINUTE_MS;

    const refresh = () => {
      // An update that fails takes the last weather from the calendar menu too.
      if (network.connectivity === Gio.NetworkConnectivity.LOCAL) return;

      refreshAt = Date.now() + REFRESH_MS;
      client.update();
    };
    const syncVisible = () => {
      pill.visible = client.available && Date.now() - updatedAt < STALE_MS;
    };

    this.scope.connect(client, 'changed', () => {
      if (client.loading) return;

      const now = Date.now();
      if (pill.update(client.info)) {
        updatedAt = now;
        retryMs = MINUTE_MS;
      } else {
        refreshAt = now + retryMs;
        retryMs = Math.min(retryMs * 2, REFRESH_MS);
      }
      syncVisible();
    });
    this.scope.connect(network, 'notify::connectivity', refresh);
    watchMinutes(this.scope, () => {
      if (Date.now() >= refreshAt) refresh();
      // The user may have set another unit.
      else pill.update(client.info);
      syncVisible();
    });
    refresh();
  }

  override disable(): void {
    this.scope.dispose();
  }
}
