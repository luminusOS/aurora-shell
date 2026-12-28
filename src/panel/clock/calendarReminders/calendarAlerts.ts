import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import { formatTime } from 'resource:///org/gnome/shell/misc/dateUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { gettext as _ } from '~/shared/i18n.ts';

import {
  getOccurrenceId,
  getStartingEvents,
  type CalendarEvent,
} from './calendarRemindersLogic.ts';
import { takeEvolutionReminders } from './evolutionReminders.ts';

const CALENDAR_ID = 'org.gnome.Calendar.desktop';
const ICON_NAME = 'org.gnome.Calendar';

/** Notifies the reminders of Evolution and, if asked to, the start of every event. */
export class CalendarAlerts {
  private readonly _scope = new LifecycleScope();
  private readonly _shown = new Map<MessageTray.Notification, CalendarEvent>();
  /** When each event that was snoozed shows again. */
  private readonly _snoozed = new Map<CalendarEvent, number>();
  private readonly _started = new Set<string>();
  private _source: MessageTray.Source | null = null;

  constructor(private readonly _getSnoozeMinutes: () => number) {
    takeEvolutionReminders(this._scope, (event) => this.show(event));
  }

  destroy(): void {
    this._scope.dispose();
    this._source?.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
  }

  show(event: CalendarEvent): void {
    const start = formatTime(new Date(event.startEpochSeconds * 1000), { timeOnly: true });
    const end = formatTime(new Date(event.endEpochSeconds * 1000), { timeOnly: true });
    const source = this._getSource();
    const notification = new MessageTray.Notification({
      source,
      title: _('Calendar reminder'),
      body: `${event.title || _('Calendar event')}\n${start} – ${end}`,
      iconName: ICON_NAME,
      urgency: MessageTray.Urgency.HIGH,
    });
    notification.connect('activated', () => openCalendar(event));
    notification.addAction(_('Open Calendar'), () => openCalendar(event));
    notification.addAction(_('Snooze'), () => {
      const now = Math.floor(Date.now() / 1000);
      this._snoozed.set(event, now + this._getSnoozeMinutes() * 60);
    });
    notification.connect('destroy', () => this._shown.delete(notification));
    this._shown.set(notification, event);
    source.addNotification(notification);
  }

  /** Shows the events that have just started, even after an earlier reminder. */
  showStarting(events: readonly CalendarEvent[], now: number): void {
    for (const event of getStartingEvents(events, now)) {
      const id = getOccurrenceId(event);
      if (this._started.has(id)) continue;

      this._started.add(id);
      this.show(event);
    }
  }

  /** Shows again the snoozed reminders whose time has come. */
  showSnoozed(now: number): void {
    for (const [event, end] of this._snoozed) {
      if (end > now) continue;

      this._snoozed.delete(event);
      this.show(event);
    }
  }

  withdraw(events: readonly CalendarEvent[]): void {
    const ids = new Set(events.map(getOccurrenceId));
    for (const event of this._snoozed.keys()) {
      if (ids.has(getOccurrenceId(event))) this._snoozed.delete(event);
    }
    for (const [notification, event] of this._shown) {
      if (ids.has(getOccurrenceId(event))) notification.destroy();
    }
  }

  private _getSource(): MessageTray.Source {
    if (this._source) return this._source;

    const source = new MessageTray.Source({
      title: _('Calendar Reminders'),
      iconName: ICON_NAME,
    });
    source.connect('destroy', () => {
      this._source = null;
    });
    Main.messageTray.add(source);
    this._source = source;
    return source;
  }
}

/** Shows the event in GNOME Calendar, or else opens the calendar that the user has. */
function openCalendar({ startEpochSeconds, calendarUuid }: CalendarEvent): void {
  Main.overview.hide();
  Main.panel.closeCalendar();

  const context = global.create_app_launch_context(0, -1);
  const command = Shell.AppSystem.get_default().lookup_app(CALENDAR_ID)?.app_info.get_commandline();
  if (!command) {
    Gio.AppInfo.get_default_for_type('text/calendar', false)?.launch([], context);
    return;
  }

  const date = GLib.DateTime.new_from_unix_local(startEpochSeconds).format('%x %H:%M')!;
  const options = `--date ${GLib.shell_quote(date)} --uuid ${GLib.shell_quote(calendarUuid)}`;
  // Its command ends with a place for files, which a Flatpak puts between two marks.
  Gio.AppInfo.create_from_commandline(
    command.replace(/( @@u?)? %[uUfF]( @@)?$/u, '').concat(' ', options),
    null,
    Gio.AppInfoCreateFlags.SUPPORTS_STARTUP_NOTIFICATION,
  ).launch([], context);
}
