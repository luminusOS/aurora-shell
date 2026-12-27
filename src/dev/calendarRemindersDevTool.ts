import GLib from 'gi://GLib';
import { formatTime } from 'resource:///org/gnome/shell/misc/dateUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedTimeout } from '~/core/mainLoop.ts';
import type { SettingsManager } from '~/core/settings.ts';
import type { Module } from '~/module.ts';
import {
  getEvolutionSettings,
  REMINDERS_KEY,
} from '~/panel/clock/calendarReminders/evolutionReminders.ts';
import { action } from './protocol.ts';

const MODULE_KEY = 'calendar-reminders';
const CALENDAR = 'aurora-dev';
const MINUTE_MS = 60_000;

type ShellEvent = { id: string; summary: string; date: Date; end: Date };

/** Adds events to the calendar of the Shell, which Calendar Reminders follows. */
export class CalendarRemindersDevTool {
  readonly key = MODULE_KEY;
  readonly title = 'Calendar Reminders';

  private readonly _dateMenu: any = Main.panel.statusArea.dateMenu;
  private readonly _scope = new LifecycleScope();
  private _withReminder = true;

  constructor(
    private readonly _settings: SettingsManager,
    private readonly _getModule: (key: string) => Module | null,
  ) {}

  get events(): ShellEvent[] {
    const events: ShellEvent[] = [...this._dateMenu._eventSource._events.values()];
    return events.filter(({ id }) => id.startsWith(CALENDAR));
  }

  describe() {
    const { events } = this;
    const isDisabled = !this._getModule(MODULE_KEY);
    const isEmpty = events.length === 0;
    return {
      details: [
        isDisabled ? 'Calendar Reminders disabled' : `${events.length} fake events`,
        ...events.map(({ summary, date }) => `${summary}: ${formatTime(date, { timeOnly: true })}`),
      ],
      actions: [
        action('addSoonEvent', 'Add Soon', () => this.addEvent(1), isDisabled),
        action('addCurrentEvent', 'Add Now', () => this.addEvent(0), isDisabled),
        action(
          'calendar-with-reminder',
          'With Reminder',
          () => this.setWithReminder(!this._withReminder),
          isDisabled,
          this._withReminder,
        ),
        action('triggerAlert', 'Trigger Alert', () => this.remind(events[0]!), isEmpty),
        action('openCalendar', 'Open Calendar', () => this._dateMenu.menu.open(), isDisabled),
        action('clearEvents', 'Clear Fake', () => this.clearEvents(), isEmpty),
      ],
    };
  }

  destroy(): void {
    this._scope.dispose();
    this.clearEvents();
  }

  setWithReminder(withReminder: boolean): void {
    this._withReminder = withReminder;
  }

  addEvent(minutesToStart: number): void {
    const { _eventSource: source } = this._dateMenu;
    const date = new Date(Date.now() + minutesToStart * MINUTE_MS);
    const event: ShellEvent = {
      id: `${CALENDAR}\n${GLib.uuid_string_random()}\n`,
      summary: minutesToStart > 0 ? 'Dev event in 1 minute' : 'Dev event now',
      date,
      end: new Date(date.getTime() + 30 * MINUTE_MS),
    };
    source._events.set(event.id, event);
    source.emit('changed');

    if (!this._withReminder) return;

    createManagedTimeout(this._scope).schedule(minutesToStart * MINUTE_MS, () => {
      if (source._events.has(event.id)) this.remind(event);
    });
  }

  /** Does what Evolution does at the time of a reminder. */
  remind({ id, summary, date, end }: ShellEvent): boolean {
    const evolution = getEvolutionSettings();
    const isEnabled =
      this._getModule(MODULE_KEY) !== null &&
      this._settings.getBoolean('calendar-reminders-alerts-enabled');
    if (!evolution || !isEnabled) return false;

    const [calendar, event] = id.split('\n');
    const alarm = GLib.uuid_string_random();
    const times = [Date.now(), date.getTime(), end.getTime()].map((ms) => Math.floor(ms / 1000));
    const ics = `UID:${event}\nSUMMARY:${summary}`;
    evolution.set_strv(REMINDERS_KEY, [[calendar, alarm, ...times, ics].join('\n')]);
    return true;
  }

  clearEvents(): void {
    const { _eventSource: source } = this._dateMenu;
    for (const { id } of this.events) source._events.delete(id);
    source.emit('changed');
  }
}
