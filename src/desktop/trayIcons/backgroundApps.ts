import Gio from 'gi://Gio';
import type GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import { loadInterfaceXML } from 'resource:///org/gnome/shell/misc/dbusUtils.js';
import { spawn } from 'resource:///org/gnome/shell/misc/util.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import type { SettingsManager } from '~/core/settings.ts';
import type { SniWatcher } from '~/desktop/trayIcons/sniWatcher.ts';
import type { TrayContainer } from '~/desktop/trayIcons/trayContainer.ts';
import type { TrayItem } from '~/desktop/trayIcons/trayIconItem.ts';
import { gettext as _ } from '~/shared/i18n.ts';

type BackgroundApp = { app_id: GLib.Variant; message?: GLib.Variant };

const BUS_NAME = 'org.freedesktop.background.Monitor';
const OBJECT_PATH = '/org/freedesktop/background/monitor';

const BackgroundMonitorProxy: any = Gio.DBusProxy.makeProxyWrapper(
  loadInterfaceXML('org.freedesktop.background.Monitor'),
);

/** Shows the Flatpak applications that run without a window. */
export class BackgroundApps {
  private _proxy: any = null;
  private _shownIds = new Set<string>();

  constructor(
    scope: LifecycleScope,
    private readonly _tray: TrayContainer,
    private readonly _settings: SettingsManager,
    private readonly _watcher: SniWatcher,
  ) {
    const cancellable = new Gio.Cancellable();
    scope.onDispose(() => cancellable.cancel());
    scope.connect(_settings, 'changed::tray-icons-dedup-bg-apps', () => this.sync());

    new BackgroundMonitorProxy(
      Gio.DBus.session,
      BUS_NAME,
      OBJECT_PATH,
      (proxy: any, error: unknown) => {
        if (cancellable.is_cancelled()) return;
        if (error) {
          logger.warn(`Could not watch background apps: ${error}`, { prefix: 'AuroraTray' });
          return;
        }

        this._proxy = proxy;
        scope.connect(proxy, 'g-properties-changed', () => this.sync());
        this.sync();
      },
      cancellable,
      Gio.DBusProxyFlags.DO_NOT_AUTO_START,
    );
  }

  /** To be called when the watcher finds or loses an application. */
  sync(): void {
    const items = this._createItems();
    for (const item of items) this._tray.setItem(item);

    const ids = new Set(items.map(({ id }) => id));
    for (const id of this._shownIds) {
      if (!ids.has(id)) this._tray.removeItem(id);
    }
    this._shownIds = ids;
  }

  private _createItems(): TrayItem[] {
    const backgroundApps: BackgroundApp[] = this._proxy?.BackgroundApps || [];
    const hidesDuplicates = this._settings.getBoolean('tray-icons-dedup-bg-apps');

    return backgroundApps.flatMap(({ app_id, message }) => {
      const id = app_id.unpack() as string;
      const app = Shell.AppSystem.get_default().lookup_app(`${id}.desktop`);
      if (!app || (hidesDuplicates && this._watcher.hasFlatpak(id))) return [];

      return [createItem(id, app, message ? (message.unpack() as string) : '')];
    });
  }
}

function createItem(id: string, app: Shell.App, message: string): TrayItem {
  return {
    id: `bg:${id}`,
    icon: app.get_icon(),
    tooltip: message,
    needsAttention: false,
    activate: () => app.activate(),
    getMenu: async () => [
      { label: _('Open'), enabled: true, activate: () => app.activate() },
      { label: _('Quit'), enabled: true, activate: () => quit(id, app) },
    ],
  };
}

async function quit(id: string, app: Shell.App): Promise<void> {
  try {
    await app.activate_action('quit', null, 0, -1, null);
  } catch {
    // Not every application has that action.
    spawn(['flatpak', 'kill', id]);
  }
}
