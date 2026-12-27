import { Module } from '~/module.ts';
import { gettext as _ } from '~/shared/i18n.ts';
import { watchMinutes } from '~/shared/minutes.ts';

import { CalendarAlerts } from './calendarAlerts.ts';
import {
  findPanelEvent,
  formatDelay,
  getOccurrenceId,
  getWithdrawnEvents,
  truncateTitle,
} from './calendarRemindersLogic.ts';
import { CalendarRemindersPill } from './calendarRemindersPill.ts';
import { UpcomingEvents } from './upcomingEvents.ts';

const ALERTS_KEY = 'calendar-reminders-alerts-enabled';
const FORCE_REMINDERS_KEY = 'calendar-reminders-force-reminders';
const SNOOZE_MINUTES_KEY = 'calendar-reminders-snooze-minutes';
const REVEAL_MINUTES_KEY = 'calendar-reminders-panel-reveal-interval-minutes';
const LOOKAHEAD_MINUTES_KEY = 'calendar-reminders-panel-lookahead-minutes';
const EXCLUDE_ALL_DAY_KEY = 'calendar-reminders-exclude-all-day-events';

const getNow = () => Math.floor(Date.now() / 1000);

/** Shows the next event beside the clock and notifies the reminders of the calendars. */
export class CalendarReminders extends Module {
  private _events!: UpcomingEvents;
  private _pill!: CalendarRemindersPill;
  private _alerts: CalendarAlerts | null = null;
  private _shownId: string | null = null;
  private _minutesToReveal = 0;

  override enable(): void {
    this._pill = new CalendarRemindersPill(this.scope);
    this._events = new UpcomingEvents(this.scope, () => this._update());

    const { settings } = this.context;
    this.scope.connect(settings, `changed::${ALERTS_KEY}`, () => this._syncAlerts());
    this.scope.connect(settings, `changed::${FORCE_REMINDERS_KEY}`, () => this._update());
    this.scope.connect(settings, `changed::${LOOKAHEAD_MINUTES_KEY}`, () => this._syncPanel());
    this.scope.connect(settings, `changed::${EXCLUDE_ALL_DAY_KEY}`, () => this._syncPanel());
    this.scope.onDispose(() => this._alerts?.destroy());
    this._syncAlerts();

    watchMinutes(this.scope, () => {
      this._minutesToReveal--;
      this._update();
    });
    this._update();
  }

  override disable(): void {
    this.scope.dispose();
  }

  private _syncAlerts(): void {
    const { settings } = this.context;
    this._alerts?.destroy();
    this._alerts = settings.getBoolean(ALERTS_KEY)
      ? new CalendarAlerts(() => settings.getInt(SNOOZE_MINUTES_KEY))
      : null;
  }

  private _update(): void {
    const before = this._events.list;
    this._events.refresh();

    const now = getNow();
    this._alerts?.withdraw(getWithdrawnEvents(before, this._events.list, now));
    this._alerts?.showSnoozed(now);
    if (this.context.settings.getBoolean(FORCE_REMINDERS_KEY))
      this._alerts?.showStarting(this._events.list, now);
    this._syncPanel();
  }

  private _syncPanel(): void {
    const { settings } = this.context;
    const now = getNow();
    const event = findPanelEvent(this._events.list, now, {
      excludeAllDayEvents: settings.getBoolean(EXCLUDE_ALL_DAY_KEY),
      lookaheadSeconds: settings.getInt(LOOKAHEAD_MINUTES_KEY) * 60,
    });
    if (!event) {
      this._shownId = null;
      this._pill.hide();
      return;
    }

    const delay = event.startEpochSeconds - now;
    const title = truncateTitle(event.title || _('Calendar event'));
    this._pill.text = `${title} · ${delay > 0 ? formatDelay(delay) : _('now')}`;
    const id = getOccurrenceId(event);
    if (id === this._shownId && this._minutesToReveal > 0) return;

    this._shownId = id;
    this._minutesToReveal = settings.getInt(REVEAL_MINUTES_KEY);
    this._pill.show();
  }
}
