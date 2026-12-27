import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { ManagedTimeout } from '~/core/mainLoop.ts';
import { fetchMenu } from '~/desktop/trayIcons/dbusMenu.ts';
import { findSniIcon, type SniPixmap } from '~/desktop/trayIcons/sniIcon.ts';
import type { TrayItem } from '~/desktop/trayIcons/trayIconItem.ts';
import type { TrayMenuEntry } from '~/desktop/trayIcons/trayMenu.ts';

const INTERFACE = 'org.kde.StatusNotifierItem';
const REFRESH_DELAY_MS = 10;
const LOG_OPTIONS = { prefix: 'AuroraTray' };

const PROPERTY_TYPES = {
  Status: 's',
  IconName: 's',
  IconPixmap: 'a(iiay)',
  AttentionIconName: 's',
  AttentionIconPixmap: 'a(iiay)',
  IconThemePath: 's',
  ToolTip: '(sa(iiay)ss)',
  Menu: 'o',
};

type SniProperties = {
  Status?: string;
  IconName?: string;
  IconPixmap?: SniPixmap[];
  AttentionIconName?: string;
  AttentionIconPixmap?: SniPixmap[];
  IconThemePath?: string;
  ToolTip?: [iconName: string, iconPixmap: SniPixmap[], title: string, description: string];
  Menu?: string;
};

/** An icon that an application describes with a StatusNotifierItem. */
export class SniItem implements TrayItem {
  readonly id: string;
  flatpakId: string | null = null;
  private readonly _scope = new LifecycleScope();
  private readonly _refreshTimeout = new ManagedTimeout(this._scope);
  private readonly _cancellable = new Gio.Cancellable();
  private _properties: SniProperties = {};

  constructor(
    private readonly _busName: string,
    private readonly _path: string,
    private readonly _onChanged: () => void,
    onGone: () => void,
  ) {
    this.id = `${_busName}${_path}`;

    const bus = Gio.DBus.session;
    const { NONE } = Gio.BusNameWatcherFlags;
    const watchId = bus.watch_name(_busName, NONE, null, onGone);
    // Its signals only tell that something changed, and applications do not agree on which to use.
    const signalId = bus.signal_subscribe(
      _busName,
      null,
      null,
      _path,
      null,
      Gio.DBusSignalFlags.NONE,
      () => {
        if (this._refreshTimeout.active) return;

        this._refreshTimeout.schedule(REFRESH_DELAY_MS, () => this._refresh());
      },
    );
    this._scope.onDispose(() => {
      bus.unwatch_name(watchId);
      bus.signal_unsubscribe(signalId);
      this._cancellable.cancel();
    });
    this._refresh();
  }

  get needsAttention(): boolean {
    return this._properties.Status === 'NeedsAttention';
  }

  get icon(): Gio.Icon | null {
    const {
      IconName = '',
      IconPixmap = [],
      AttentionIconName = '',
      AttentionIconPixmap = [],
      IconThemePath = '',
    } = this._properties;
    return (
      (this.needsAttention && findSniIcon(AttentionIconName, IconThemePath, AttentionIconPixmap)) ||
      findSniIcon(IconName, IconThemePath, IconPixmap)
    );
  }

  get tooltip(): string {
    const [, , title, description] = this._properties.ToolTip || ['', [], '', ''];
    return description || title;
  }

  activate(x: number, y: number): void {
    this._call('Activate', x, y);
  }

  secondaryActivate(x: number, y: number): void {
    this._call('SecondaryActivate', x, y);
  }

  async getMenu(x: number, y: number, cancellable: Gio.Cancellable): Promise<TrayMenuEntry[]> {
    const { Menu: path } = this._properties;
    if (path) return fetchMenu(this._busName, path, cancellable);

    this._call('ContextMenu', x, y);
    return [];
  }

  destroy(): void {
    this._scope.dispose();
  }

  private _call(method: string, x: number, y: number): void {
    Gio.DBus.session
      .call(
        this._busName,
        this._path,
        INTERFACE,
        method,
        new GLib.Variant('(ii)', [x, y]),
        null,
        Gio.DBusCallFlags.NONE,
        -1,
        null,
      )
      .catch((e) => logger.warn(`${method} failed for ${this.id}: ${e}`, LOG_OPTIONS));
  }

  private async _refresh(): Promise<void> {
    try {
      const reply = await Gio.DBus.session.call(
        this._busName,
        this._path,
        'org.freedesktop.DBus.Properties',
        'GetAll',
        new GLib.Variant('(s)', [INTERFACE]),
        new GLib.VariantType('(a{sv})'),
        Gio.DBusCallFlags.NONE,
        -1,
        this._cancellable,
      );
      this._properties = unpackProperties(reply);
    } catch (e) {
      if (!this._cancellable.is_cancelled())
        logger.warn(`Could not read ${this.id}: ${e}`, LOG_OPTIONS);
    }
    if (!this._cancellable.is_cancelled()) this._onChanged();
  }
}

/** Leaves out those of another type than in the specification. */
function unpackProperties(reply: GLib.Variant): SniProperties {
  const [values] = reply.deepUnpack() as [Record<string, GLib.Variant>];
  const isValid = ([name, type]: [string, string]) => values[name]?.get_type_string() === type;
  const names = Object.entries(PROPERTY_TYPES).filter(isValid);
  return Object.fromEntries(names.map(([name]) => [name, values[name]!.deepUnpack()]));
}
