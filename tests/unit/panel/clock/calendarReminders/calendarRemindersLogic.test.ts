import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  coversWholeDays,
  findPanelEvent,
  formatDelay,
  getStartingEvents,
  getWithdrawnEvents,
  truncateTitle,
  type CalendarEvent,
} from '~/panel/clock/calendarReminders/calendarRemindersLogic.ts';

const NOW = 1_700_000_000;
const PANEL_OPTIONS = { excludeAllDayEvents: false, lookaheadSeconds: 3600 };

function event(title: string, overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    calendarUuid: `calendar-1:${title}`,
    title,
    startEpochSeconds: NOW + 300,
    endEpochSeconds: NOW + 1800,
    isAllDay: false,
    ...overrides,
  };
}

const getTitles = (events: readonly CalendarEvent[]) => events.map(({ title }) => title);

test('calendarReminders: only events from midnight to midnight cover whole days', () => {
  const midnight = new Date(2026, 5, 10);
  const nextMidnight = new Date(2026, 5, 11);
  const noon = new Date(2026, 5, 10, 12);

  assert.equal(coversWholeDays(midnight, nextMidnight), true);
  assert.equal(coversWholeDays(midnight, noon), false);
  assert.equal(coversWholeDays(noon, nextMidnight), false);
  assert.equal(coversWholeDays(midnight, midnight), false);
});

test('calendarReminders: starting events exclude stale, ended and all-day events', () => {
  const events = [
    event('future', { startEpochSeconds: NOW + 1 }),
    event('stale', { startEpochSeconds: NOW - 61 }),
    event('boundary', { startEpochSeconds: NOW - 60 }),
    event('now', { startEpochSeconds: NOW }),
    event('simultaneous', { startEpochSeconds: NOW }),
    event('ended', { startEpochSeconds: NOW - 30, endEpochSeconds: NOW }),
    event('all-day', { startEpochSeconds: NOW, isAllDay: true }),
  ];

  assert.deepEqual(getTitles(getStartingEvents(events, NOW)), ['boundary', 'now', 'simultaneous']);
});

test('calendarReminders: removed and moved events are withdrawn, but not ended ones', () => {
  const kept = event('kept');
  const moved = event('moved');
  const removed = event('removed');
  const ended = event('ended', { endEpochSeconds: NOW });
  const after = [
    { ...kept, title: 'Renamed' },
    { ...moved, startEpochSeconds: moved.startEpochSeconds + 60 },
  ];

  assert.deepEqual(getTitles(getWithdrawnEvents([kept, moved, removed, ended], after, NOW)), [
    'moved',
    'removed',
  ]);
});

test('calendarReminders: the panel shows the current event or else the next one', () => {
  const later = event('later', { startEpochSeconds: NOW + 1200 });
  const next = event('next', { startEpochSeconds: NOW + 600 });
  const current = event('current', { startEpochSeconds: NOW - 600 });
  const ended = event('ended', { startEpochSeconds: NOW - 900, endEpochSeconds: NOW });

  const find = (events: CalendarEvent[]) => findPanelEvent(events, NOW, PANEL_OPTIONS);
  assert.equal(find([later, next, current, ended])?.title, 'current');
  assert.equal(find([later, next, ended])?.title, 'next');
  assert.equal(find([ended]), null);
});

test('calendarReminders: the panel respects its lookahead and the all-day setting', () => {
  const allDay = event('all-day', { startEpochSeconds: NOW - 600, isAllDay: true });
  const next = event('next', { startEpochSeconds: NOW + 600 });

  const options = { excludeAllDayEvents: true, lookaheadSeconds: 600 };
  assert.equal(findPanelEvent([allDay, next], NOW, PANEL_OPTIONS)?.title, 'all-day');
  assert.equal(findPanelEvent([allDay, next], NOW, options)?.title, 'next');
  assert.equal(findPanelEvent([next], NOW, { ...options, lookaheadSeconds: 599 }), null);
});

test('calendarReminders: the panel text is short', () => {
  assert.equal(formatDelay(1), '1m');
  assert.equal(formatDelay(900), '15m');
  assert.equal(formatDelay(3600), '1h');
  assert.equal(formatDelay(23 * 3600), '23h');

  assert.equal(truncateTitle('Planning'), 'Planning');
  assert.equal(truncateTitle('x'.repeat(24)), 'x'.repeat(24));
  assert.equal(truncateTitle('x'.repeat(25)), `${'x'.repeat(23)}…`);
});
