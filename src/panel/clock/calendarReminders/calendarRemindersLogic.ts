export type CalendarEvent = {
  /** The calendar and the event, as GNOME Calendar needs them to show it. */
  calendarUuid: string;
  title: string;
  startEpochSeconds: number;
  endEpochSeconds: number;
  isAllDay: boolean;
};

export type PanelOptions = {
  excludeAllDayEvents: boolean;
  /** How long before its start an event shows in the panel. */
  lookaheadSeconds: number;
};

const MAX_PANEL_TITLE_LENGTH = 24;
// The panel is updated once in a minute, and the device may wake up in the middle of one.
const LATE_START_SECONDS = 60;

/** The calendar of the Shell does not tell, but an all-day event starts and ends at midnight. */
export function coversWholeDays(start: Date, end: Date): boolean {
  const isMidnight = (date: Date) =>
    date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0;
  return end > start && isMidnight(start) && isMidnight(end);
}

/** Is the same in the calendar of the Shell and in the reminders of Evolution. */
export function getOccurrenceId({ calendarUuid, startEpochSeconds }: CalendarEvent): string {
  return `${calendarUuid}:${startEpochSeconds}`;
}

export function getStartingEvents(events: readonly CalendarEvent[], now: number): CalendarEvent[] {
  return events.filter(
    ({ isAllDay, startEpochSeconds: start, endEpochSeconds: end }) =>
      !isAllDay && start <= now && now - start <= LATE_START_SECONDS && end > now,
  );
}

/** Events that were removed or moved, but not the ones that just ended. */
export function getWithdrawnEvents(
  before: readonly CalendarEvent[],
  after: readonly CalendarEvent[],
  now: number,
): CalendarEvent[] {
  const ids = new Set(after.map(getOccurrenceId));
  return before.filter((event) => event.endEpochSeconds > now && !ids.has(getOccurrenceId(event)));
}

/** What the panel shows: an event that is going on, or else the next one. */
export function findPanelEvent(
  events: readonly CalendarEvent[],
  now: number,
  { excludeAllDayEvents, lookaheadSeconds }: PanelOptions,
): CalendarEvent | null {
  const candidates = events
    .filter(({ endEpochSeconds }) => endEpochSeconds > now)
    .filter(({ isAllDay }) => !(excludeAllDayEvents && isAllDay))
    .sort((a, b) => a.startEpochSeconds - b.startEpochSeconds);
  const [first] = candidates;
  return first && first.startEpochSeconds - now <= lookaheadSeconds ? first : null;
}

export function truncateTitle(title: string): string {
  if (title.length <= MAX_PANEL_TITLE_LENGTH) return title;

  return `${title.slice(0, MAX_PANEL_TITLE_LENGTH - 1)}…`;
}

export function formatDelay(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes}m` : `${Math.round(seconds / 3600)}h`;
}
