import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { waitForFrame } from './testUtils.js';

const ITEM_PATH = '/StatusNotifierItem';
const MENU_PATH = '/MenuBar';

const createItemInfo = (toolTipType) =>
  Gio.DBusInterfaceInfo.new_for_xml(`
<node>
  <interface name="org.kde.StatusNotifierItem">
    <property name="Id" type="s" access="read"/>
    <property name="Status" type="s" access="read"/>
    <property name="Title" type="s" access="read"/>
    <property name="DesktopEntry" type="s" access="read"/>
    <property name="IconName" type="s" access="read"/>
    <property name="IconThemePath" type="s" access="read"/>
    <property name="IconPixmap" type="a(iiay)" access="read"/>
    <property name="AttentionIconName" type="s" access="read"/>
    <property name="AttentionIconPixmap" type="a(iiay)" access="read"/>
    <property name="ToolTip" type="${toolTipType}" access="read"/>
    <property name="Menu" type="o" access="read"/>
    <method name="Activate"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
    <method name="SecondaryActivate"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
    <method name="ContextMenu"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
    <signal name="NewStatus"><arg type="s"/></signal>
    <signal name="NewIcon"/>
    <signal name="NewAttentionIcon"/>
    <signal name="NewTitle"/>
    <signal name="NewToolTip"/>
  </interface>
</node>`);
const ITEM_INFO = createItemInfo('(sa(iiay)ss)');
/** Some applications ignore the specification. */
const TEXT_TOOLTIP_ITEM_INFO = createItemInfo('s');

const MENU_INFO = Gio.DBusInterfaceInfo.new_for_xml(`
<node>
  <interface name="com.canonical.dbusmenu">
    <method name="GetLayout">
      <arg type="i" direction="in"/>
      <arg type="i" direction="in"/>
      <arg type="as" direction="in"/>
      <arg type="u" direction="out"/>
      <arg type="(ia{sv}av)" direction="out"/>
    </method>
    <method name="AboutToShow">
      <arg type="i" direction="in"/>
      <arg type="b" direction="out"/>
    </method>
    <method name="Event">
      <arg type="i" direction="in"/>
      <arg type="s" direction="in"/>
      <arg type="v" direction="in"/>
      <arg type="u" direction="in"/>
    </method>
  </interface>
</node>`);

const MONITOR_INFO = Gio.DBusInterfaceInfo.new_for_xml(`
<node>
  <interface name="org.freedesktop.background.Monitor">
    <property name="BackgroundApps" type="aa{sv}" access="read"/>
    <property name="version" type="u" access="read"/>
  </interface>
</node>`);

const running = new Set();

/** The Shell sees another application in each of these, because of their own connections. */
class Client {
  constructor(busName = null) {
    this._connection = Gio.DBusConnection.new_for_address_sync(
      Gio.dbus_address_get_for_bus_sync(Gio.BusType.SESSION, null),
      Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT |
        Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
      null,
      null,
    );
    this.busName = busName || this._connection.get_unique_name();
    if (busName)
      Gio.bus_own_name_on_connection(
        this._connection,
        busName,
        Gio.BusNameOwnerFlags.NONE,
        null,
        null,
      );
    running.add(this);
  }

  exit() {
    if (running.delete(this)) this._connection.close_sync(null);
  }
}

export function exitAllClients() {
  for (const client of running) client.exit();
}

function packMenu({ id = 0, children = [], ...properties }) {
  const variants = Object.entries(properties).map(([name, value]) => [
    name.replaceAll('_', '-'),
    new GLib.Variant({ string: 's', boolean: 'b', number: 'i' }[typeof value], value),
  ]);
  return [
    id,
    Object.fromEntries(variants),
    children.map((child) => new GLib.Variant('(ia{sv}av)', packMenu(child))),
  ];
}

/** An application with one icon in the tray. Its `calls` are what the Shell asked it to do. */
export class TrayClient extends Client {
  constructor({ menu = null, busName = null, ...properties }) {
    super(busName);
    this.calls = [];
    this.menu = menu;
    Object.assign(this, { Status: 'Active', ...properties });
    const info = typeof this.ToolTip === 'string' ? TEXT_TOOLTIP_ITEM_INFO : ITEM_INFO;
    this._item = Gio.DBusExportedObject.wrapJSObject(info, this);
    this._item.export(this._connection, ITEM_PATH);
    if (menu) {
      this.Menu = MENU_PATH;
      this._menuObject = Gio.DBusExportedObject.wrapJSObject(MENU_INFO, this);
      this._menuObject.export(this._connection, MENU_PATH);
    }
  }

  /** By default as Qt does. libappindicator gives only the path of its item. */
  register(service = this.busName) {
    return new Promise((resolve, reject) => {
      this._connection.call(
        'org.kde.StatusNotifierWatcher',
        '/StatusNotifierWatcher',
        'org.kde.StatusNotifierWatcher',
        'RegisterStatusNotifierItem',
        new GLib.Variant('(s)', [service]),
        null,
        Gio.DBusCallFlags.NONE,
        -1,
        null,
        (_connection, result) => {
          try {
            resolve(this._connection.call_finish(result));
          } catch (error) {
            reject(error);
          }
        },
      );
    });
  }

  /** Registers whenever a tray appears, as applications that keep running do. */
  registerWithEveryTray() {
    Gio.bus_watch_name_on_connection(
      this._connection,
      'org.kde.StatusNotifierWatcher',
      Gio.BusNameWatcherFlags.NONE,
      () => this.register().catch(() => {}),
      null,
    );
  }

  /** Resolves to the calls that were not taken yet, when there are at least this many. */
  async waitForCalls(count) {
    await waitForFrame(() => this.calls.length >= count, `${count} calls`);
    return this.calls.splice(0);
  }

  setStatus(status) {
    this.Status = status;
    this._item.emit_signal('NewStatus', new GLib.Variant('(s)', [status]));
  }

  setIcon(properties) {
    Object.assign(this, properties);
    this._item.emit_signal('NewIcon', null);
  }

  Activate(x, y) {
    this.calls.push(`Activate ${x},${y}`);
  }

  SecondaryActivate(x, y) {
    this.calls.push(`SecondaryActivate ${x},${y}`);
  }

  ContextMenu(x, y) {
    this.calls.push(`ContextMenu ${x},${y}`);
  }

  AboutToShow(id) {
    this.calls.push(`AboutToShow ${id}`);
    return false;
  }

  GetLayout(parent, depth, properties) {
    this.calls.push(`GetLayout ${parent} ${depth} [${properties}]`);
    return [1, packMenu({ children: this.menu })];
  }

  Event(id, type) {
    this.calls.push(`Event ${id} ${type}`);
  }
}

/** The service of the portal that lists the applications running without a window. */
export class BackgroundMonitor extends Client {
  version = 1;
  BackgroundApps = [];

  constructor() {
    super('org.freedesktop.background.Monitor');
    this._monitor = Gio.DBusExportedObject.wrapJSObject(MONITOR_INFO, this);
    this._monitor.export(this._connection, '/org/freedesktop/background/monitor');
  }

  setApps(apps) {
    this.BackgroundApps = apps.map((app) =>
      Object.fromEntries(
        Object.entries(app).map(([name, value]) => [name, new GLib.Variant('s', value)]),
      ),
    );
    this._monitor.emit_property_changed(
      'BackgroundApps',
      new GLib.Variant('aa{sv}', this.BackgroundApps),
    );
  }
}
