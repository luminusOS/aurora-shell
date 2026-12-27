import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { exportObject } from '~/core/exportObject.ts';
import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { SniItem } from '~/desktop/trayIcons/sniItem.ts';
import type { TrayContainer } from '~/desktop/trayIcons/trayContainer.ts';

Gio._promisify(Gio.File.prototype, 'load_contents_async');

const BUS_NAME = 'org.kde.StatusNotifierWatcher';
const OBJECT_PATH = '/StatusNotifierWatcher';
const DEFAULT_ITEM_PATH = '/StatusNotifierItem';
const LOG_OPTIONS = { prefix: 'AuroraTray' };

const WATCHER_INFO = Gio.DBusInterfaceInfo.new_for_xml(`
<node>
  <interface name="org.kde.StatusNotifierWatcher">
    <method name="RegisterStatusNotifierItem">
      <arg name="service" type="s" direction="in"/>
    </method>
    <method name="RegisterStatusNotifierHost">
      <arg name="service" type="s" direction="in"/>
    </method>
    <property name="RegisteredStatusNotifierItems" type="as" access="read"/>
    <property name="IsStatusNotifierHostRegistered" type="b" access="read"/>
    <property name="ProtocolVersion" type="i" access="read"/>
    <signal name="StatusNotifierItemRegistered"><arg type="s"/></signal>
    <signal name="StatusNotifierItemUnregistered"><arg type="s"/></signal>
    <signal name="StatusNotifierHostRegistered"/>
  </interface>
</node>`);

/** The D-Bus service where applications register their StatusNotifierItem. */
export class SniWatcher {
  readonly IsStatusNotifierHostRegistered = true;
  readonly ProtocolVersion = 0;
  private readonly _items = new Map<string, SniItem>();
  private readonly _cancellable = new Gio.Cancellable();
  private readonly _object!: Gio.DBusExportedObject;

  constructor(
    scope: LifecycleScope,
    private readonly _tray: TrayContainer,
    private readonly _onAppsChanged: () => void,
  ) {
    try {
      this._object = exportObject(scope, WATCHER_INFO, OBJECT_PATH, this);
    } catch (e) {
      logger.warn(`Another extension already watches for tray icons: ${e}`, LOG_OPTIONS);
      return;
    }

    const bus = Gio.DBus.session;
    const nameId = bus.own_name(
      BUS_NAME,
      Gio.BusNameOwnerFlags.NONE,
      () => this.RegisterStatusNotifierHost(),
      () => logger.warn(`Another process owns ${BUS_NAME}, so it gets the icons`, LOG_OPTIONS),
    );
    scope.onDispose(() => {
      bus.unown_name(nameId);
      this._cancellable.cancel();
      for (const item of this._items.values()) item.destroy();
      this._items.clear();
    });
  }

  get RegisteredStatusNotifierItems(): string[] {
    return [...this._items.keys()];
  }

  RegisterStatusNotifierHost(): void {
    this._object.emit_signal('StatusNotifierHostRegistered', null);
  }

  /** Takes a bus name, an object path, or the former followed by the latter. */
  RegisterStatusNotifierItemAsync([service]: [string], invocation: Gio.DBusMethodInvocation): void {
    const [, busName, path] = service.match(/^([^/]*)(.*)$/s)!;
    this._add(busName || invocation.get_sender()!, path || DEFAULT_ITEM_PATH);
    invocation.return_value(null);
  }

  /** Whether any of the icons belongs to this Flatpak. */
  hasFlatpak(id: string): boolean {
    return [...this._items.values()].some((item) => item.flatpakId === id);
  }

  private _add(busName: string, path: string): void {
    if (this._items.has(`${busName}${path}`)) return;

    const item = new SniItem(
      busName,
      path,
      () => this._tray.setItem(item),
      () => this._remove(item),
    );
    this._items.set(item.id, item);
    this._object.emit_signal('StatusNotifierItemRegistered', new GLib.Variant('(s)', [item.id]));
    this._identify(item, busName);
  }

  private _remove(item: SniItem): void {
    item.destroy();
    this._items.delete(item.id);
    this._object.emit_signal('StatusNotifierItemUnregistered', new GLib.Variant('(s)', [item.id]));
    this._tray.removeItem(item.id);
    this._onAppsChanged();
  }

  private async _identify(item: SniItem, busName: string): Promise<void> {
    item.flatpakId = await this._readFlatpakId(busName);
    if (item.flatpakId && this._items.has(item.id)) this._onAppsChanged();
  }

  private async _readFlatpakId(busName: string): Promise<string | null> {
    try {
      const reply = await Gio.DBus.session.call(
        'org.freedesktop.DBus',
        '/org/freedesktop/DBus',
        'org.freedesktop.DBus',
        'GetConnectionUnixProcessID',
        new GLib.Variant('(s)', [busName]),
        new GLib.VariantType('(u)'),
        Gio.DBusCallFlags.NONE,
        -1,
        this._cancellable,
      );
      const [pid] = reply.deepUnpack() as [number];
      const file = Gio.File.new_for_path(`/proc/${pid}/root/.flatpak-info`);
      const [contents] = await file.load_contents_async(this._cancellable);
      const info = new GLib.KeyFile();
      info.load_from_bytes(contents, GLib.KeyFileFlags.NONE);
      return info.get_string('Application', 'name');
    } catch {
      // Applications outside of Flatpak do not have that file.
      return null;
    }
  }
}
