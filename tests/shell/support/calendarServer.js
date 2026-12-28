import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const NAME = 'org.gnome.Shell.CalendarServer';
const PATH = '/org/gnome/Shell/CalendarServer';
const XML = `
<node>
  <interface name="${NAME}">
    <method name="SetTimeRange">
      <arg type="x" direction="in"/>
      <arg type="x" direction="in"/>
      <arg type="b" direction="in"/>
    </method>
    <signal name="EventsAddedOrUpdated"><arg type="a(ssxxa{sv})"/></signal>
    <signal name="EventsRemoved"><arg type="as"/></signal>
    <signal name="ClientDisappeared"><arg type="s"/></signal>
    <property name="Since" type="x" access="read"/>
    <property name="Until" type="x" access="read"/>
    <property name="HasCalendars" type="b" access="read"/>
  </interface>
</node>`;

/** Gives the Shell its events, like the real one: only those in the range that it asked for last. */
export class CalendarServer {
  HasCalendars = true;
  Since = 0;
  Until = 0;
  requests = 0;
  _events = [];

  constructor() {
    this._service = Gio.DBusExportedObject.wrapJSObject(XML, this);
    this._service.export(Gio.DBus.session, PATH);
  }

  start() {
    return new Promise((resolve) => {
      const { REPLACE } = Gio.BusNameOwnerFlags;
      Gio.bus_own_name_on_connection(Gio.DBus.session, NAME, REPLACE, resolve, null);
    });
  }

  SetTimeRange(since, until) {
    this.requests++;
    this.Since = since;
    this.Until = until;
    this._addEvents();
  }

  setEvents(events) {
    const ids = this._events.map(({ id }) => id);
    this._events = events;
    this._service.emit_signal('EventsRemoved', new GLib.Variant('(as)', [ids]));
    this._addEvents();
  }

  _addEvents() {
    const events = this._events
      .filter(({ start, end }) => end > this.Since && start < this.Until)
      .map(({ id, title, start, end }) => [id, title, start, end, {}]);
    this._service.emit_signal('EventsAddedOrUpdated', new GLib.Variant('(a(ssxxa{sv}))', [events]));
  }
}
