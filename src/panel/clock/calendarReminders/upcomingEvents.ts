import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedTimeout, type ManagedTimeout } from '~/core/mainLoop.ts';

import { coversWholeDays, type CalendarEvent } from './calendarRemindersLogic.ts';

const RANGE_MS = 24 * 60 * 60 * 1000;
// The Shell drops its events before it gets the ones of another month.
const SETTLE_MS = 2000;

/** An event of the calendar of the Shell. Its id has the calendar, the event and the occurrence. */
type ShellCalendarEvent = { id: string; summary: string; date: Date; end: Date };

function convertEvent({ id, summary, date, end }: ShellCalendarEvent): CalendarEvent {
  const [calendar, event] = id.split('\n');
  return {
    calendarUuid: `${calendar}:${event}`,
    title: summary,
    startEpochSeconds: Math.floor(date.getTime() / 1000),
    endEpochSeconds: Math.floor(end.getTime() / 1000),
    isAllDay: coversWholeDays(date, end),
  };
}

/**
 * The events of the next 24 hours, which the calendar of the Shell already has. The calendar server
 * keeps a single range for everyone, so asking it for these would take the others from the Shell.
 */
export class UpcomingEvents {
  private readonly _dateMenu: any = Main.panel.statusArea.dateMenu;
  private readonly _settled: ManagedTimeout;
  private _list: readonly CalendarEvent[] = [];

  constructor(scope: LifecycleScope, onChanged: () => void) {
    this._settled = createManagedTimeout(scope);
    scope.connect(this._dateMenu._eventSource, 'changed', () =>
      this._settled.schedule(SETTLE_MS, onChanged),
    );
  }

  get list(): readonly CalendarEvent[] {
    return this._list;
  }

  /** Reads the events again, unless the Shell has the ones of another month at the moment. */
  refresh(): void {
    const { menu, _calendar: calendar, _eventSource: source } = this._dateMenu;
    const now = new Date();
    const end = new Date(now.getTime() + RANGE_MS);
    // It has the events around the date that it shows, and keeps that date until it opens again.
    if (!menu.isOpen) calendar.setDate(now);
    const isElsewhere = source._curRequestBegin > now || source._curRequestEnd < end;
    if (!isElsewhere && !this._settled.active)
      this._list = source.getEvents(now, end).map(convertEvent);
  }
}
