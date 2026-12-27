import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import { CalendarServer } from '../../../support/calendarServer.js';
import { passMinutes, restoreClock, stopClock, tick } from '../../../support/clock.js';
import {
  ensureOverviewHidden,
  EXTENSION_UUID,
  expect,
  getAuroraSettings,
  runScenarios,
  waitForCondition,
  waitForExtension,
  waitForFrame,
  waitForModuleState,
  waitForTiming,
} from '../../../support/testUtils.js';

const MODULE_KEY = 'module-calendar-reminders';
const ALERTS_KEY = 'calendar-reminders-alerts-enabled';
const FORCE_REMINDERS_KEY = 'calendar-reminders-force-reminders';
const LOOKAHEAD_KEY = 'calendar-reminders-panel-lookahead-minutes';
const EXCLUDE_ALL_DAY_KEY = 'calendar-reminders-exclude-all-day-events';
const SNOOZE_MINUTES = 5;
const REVEAL_MINUTES = 5;
const DAY = 24 * 60;

const { dateMenu } = Main.panel.statusArea;
const { get_default_for_type: getDefaultApplication } = Gio.AppInfo;
const settings = getAuroraSettings();
const evolution = new Gio.Settings({ schema_id: 'org.gnome.evolution-data-server.calendar' });
const server = new CalendarServer();
let reminders = 0;

const getPill = () =>
  dateMenu._clockDisplay
    .get_parent()
    .get_children()
    .find((child) => child.has_style_class_name('aurora-calendar-reminders-widget'));
const getPillText = () => (getPill().visible ? getPill().get_first_child().text : null);
const getSource = () =>
  Main.messageTray.getSources().find(({ title }) => title === 'Calendar Reminders');
const getNotifications = () => getSource()?.notifications || [];
const getTitles = () =>
  getNotifications()
    .map(({ body }) => body.split('\n')[0])
    .sort()
    .join();

/** An event that starts in some minutes and takes half an hour. */
function createEvent(title, minutes, length = 30) {
  const start = Math.floor(Date.now() / 1000) + minutes * 60;
  return { id: `test\n${title}\n`, title, start, end: start + length * 60 };
}

/** Does what Evolution does when the time of a reminder comes. */
function remind({ id, title, start, end }, minutesAgo = 0) {
  const [calendar, event] = id.split('\n');
  const trigger = Math.floor(Date.now() / 1000) - minutesAgo * 60;
  const ics = `UID:${event}\nSUMMARY:${title}`;
  const entry = [calendar, `alarm-${reminders++}`, trigger, start, end, ics].join('\n');
  evolution.set_strv('reminders-past', [...evolution.get_strv('reminders-past'), entry]);
  return entry;
}

function activate(title, label) {
  const notification = getNotifications().find(({ body }) => body.startsWith(title));
  notification.actions.find((action) => action.label === label).activate();
}

async function setEnabled(enabled) {
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'calendar-reminders', enabled);
}

async function setEvents(events, expected) {
  server.setEvents(events);
  await waitForFrame(() => getPillText() === expected, `"${expected}" beside the clock`);
}

function expectPill(expected, situation) {
  expect(getPillText() === expected, `${situation}, the clock has "${getPillText()}" beside it`);
}

function expectNotifications(expected, situation) {
  expect(getTitles() === expected, `${situation}, the notifications are "${getTitles()}"`);
}

async function tellsTheNextEvent() {
  const ended = createEvent('Ended', -40);
  const next = createEvent('Next', 10);
  const later = createEvent('A later one with a long title', 20);
  await setEvents([later, ended, next], 'Next · 10m');
  passMinutes(4);
  expectPill('Next · 6m', 'After four minutes');
  passMinutes(6);
  expectPill('Next · now', 'At its start');
  passMinutes(30);
  expectPill('A later one with a long… · now', 'At its end');
  passMinutes(10);
  expectPill(null, 'After the last event');
}

async function tellsItForAMoment() {
  await setEvents([createEvent('Next', 30)], 'Next · 30m');
  await waitForCondition({
    evaluate: () => !getPill().visible,
    signals: [[getPill(), 'notify::visible']],
    description: 'the event to go away',
    timeoutMs: 10_000,
  });
  passMinutes(REVEAL_MINUTES - 1);
  tick();
  expectPill(null, 'Before the interval ends');
  passMinutes(1);
  expectPill('Next · 25m', 'After the interval');
  await waitForFrame(
    () => getPill().opacity === 255 && !getPill().natural_width_set,
    'the event to take the width that it needs',
  );

  getPill().hide();
  await setEvents([createEvent('Sooner', 10), createEvent('Next', 25)], 'Sooner · 10m');
}

async function followsTheSettings() {
  const midnight = new Date(Date.now());
  midnight.setHours(0, 0, 0, 0);
  const sinceMidnight = Math.round((Date.now() - midnight.getTime()) / 60_000);
  const allDay = createEvent('All day', 0);
  allDay.start = midnight.getTime() / 1000;
  allDay.end = midnight.setDate(midnight.getDate() + 1) / 1000;
  expect(sinceMidnight < DAY - 5, 'The day ends during this test');
  await setEvents([allDay, createEvent('Soon', 3), createEvent('Far', 213)], 'Soon · 3m');

  settings.set_boolean(EXCLUDE_ALL_DAY_KEY, false);
  expectPill('All day · now', 'With the events that take the whole day');
  settings.set_boolean(EXCLUDE_ALL_DAY_KEY, true);
  settings.set_int(LOOKAHEAD_KEY, 2);
  expectPill(null, 'When only events in two minutes show');
  settings.set_int(LOOKAHEAD_KEY, 3);
  expectPill('Soon · 3m', 'When events in three minutes show');
  passMinutes(33);
  settings.set_int(LOOKAHEAD_KEY, 179);
  expectPill(null, 'When only events in less than three hours show');
  settings.set_int(LOOKAHEAD_KEY, 180);
  expectPill('Far · 3h', 'When events in three hours show');
}

async function leavesTheShellItsEvents() {
  const { _eventSource: source, _calendar: calendar, menu } = dateMenu;
  const events = Array.from({ length: 60 }, (_, day) => ({
    ...createEvent('Daily', (day - 20) * DAY + 10),
    id: `test\nDaily\n${day}`,
  }));
  await setEvents(events, 'Daily · 10m');
  const { requests } = server;
  const shown = source._events.size;
  expect(shown > 30, `The calendar of the Shell has ${shown} events`);

  await setEnabled(false);
  await setEnabled(true);
  expectPill('Daily · 10m', 'As soon as the module returns');
  passMinutes(3);
  expect(server.requests === requests, 'The module asks the calendar server for events');
  expect(source._events.size === shown, `${source._events.size} of ${shown} events remain`);

  remind(events[20]);
  menu.open({ animate: false });
  calendar.setDate(new Date(Date.now() + 70 * DAY * 60_000));
  await waitForFrame(() => source._events.size !== shown, 'the events of another month');
  await waitForTiming(2500, 'negative check: longer than the delay after a change');
  passMinutes(1);
  expect(source._events.size !== shown, 'The calendar goes back to this month');
  expectPill('Daily · 6m', 'While the calendar shows another month');
  expectNotifications('Daily', 'While the calendar shows another month');

  menu.close({ animate: false });
  passMinutes(1);
  await waitForFrame(() => source._events.size === shown, 'the events of this month');
  expectPill('Daily · 5m', 'After the calendar closes');
  expectNotifications('Daily', 'After the calendar closes');
  await setEvents([], null);
  expectNotifications('', 'After the event is removed');
}

async function showsReminders() {
  const [first, second, stale] = ['First', 'Second', 'Stale'].map((name) => createEvent(name, 10));
  const entry = remind(first);
  remind(second, 59);
  remind(stale, 61);
  expectNotifications('First,Second', 'After three reminders');
  expect(evolution.get_strv('reminders-past').length === 0, 'Evolution keeps the reminders');

  const [notification] = getNotifications();
  const labels = notification.actions.map(({ label }) => label).join();
  expect(labels === 'Open Calendar,Snooze', `The actions are ${labels}`);
  const format = (seconds) => GLib.DateTime.new_from_unix_local(seconds).format('%H:%M');
  const times = `${format(first.start)} – ${format(first.end)}`;
  expect(notification.body.endsWith(`\n${times}`), `Without ${times}: "${notification.body}"`);

  notification.destroy();
  evolution.set_strv('reminders-past', [entry]);
  expectNotifications('Second', 'After a reminder that was dismissed comes back');
}

async function snoozes() {
  remind(createEvent('First', 10));
  remind(createEvent('Second', 10));
  activate('First', 'Snooze');
  expectNotifications('Second', 'After a snooze');
  passMinutes(SNOOZE_MINUTES - 1);
  expectNotifications('Second', 'Before the snooze ends');
  passMinutes(1);
  expectNotifications('First,Second', 'After the snooze');
  passMinutes(1);
  expectNotifications('First,Second', 'Another minute later');
}

async function withdrawsReminders() {
  const kept = createEvent('Kept', 20);
  const moved = createEvent('Moved', 10);
  const removed = createEvent('Removed', 10);
  const snoozed = createEvent('Snoozed', 10);
  await setEvents([kept, moved, removed, snoozed], 'Moved · 10m');
  for (const event of [kept, moved, removed, snoozed]) remind(event);
  activate('Snoozed', 'Snooze');

  await setEvents([kept, { ...moved, start: moved.start + 900 }], 'Kept · 20m');
  expectNotifications('Kept', 'After the other events change');
  passMinutes(SNOOZE_MINUTES);
  expectNotifications('Kept', 'After the snooze of a removed event');
}

async function announcesStarts() {
  settings.set_boolean(FORCE_REMINDERS_KEY, true);
  const events = [
    createEvent('Reminded', 2),
    createEvent('Another', 2),
    createEvent('Later', 3),
    createEvent('Earlier', -2),
  ];
  await setEvents(events, 'Earlier · now');
  remind(events[0]);
  passMinutes(1);
  expectNotifications('Reminded', 'Before the start');
  passMinutes(1);
  expectNotifications('Another,Reminded,Reminded', 'At the start');
  passMinutes(1);
  expectNotifications('Another,Later,Reminded,Reminded', 'A minute later');

  settings.set_boolean(FORCE_REMINDERS_KEY, false);
  await setEvents([createEvent('Unannounced', 1)], 'Unannounced · 1m');
  passMinutes(1);
  expectNotifications('', 'At the start of another event');
  settings.set_boolean(FORCE_REMINDERS_KEY, true);
  expectNotifications('Unannounced', 'When the setting changes at the start');
}

async function givesTheRemindersBack() {
  const isShownByEvolution = () => evolution.get_boolean('notify-enable-display');
  expect(!isShownByEvolution(), 'Evolution shows its reminders too');
  remind(createEvent('First', 10));
  remind(createEvent('Second', 10));
  activate('First', 'Snooze');

  settings.set_boolean(ALERTS_KEY, false);
  expect(isShownByEvolution(), 'Without notifications, Evolution shows none');
  expectNotifications('', 'After turning the notifications off');
  settings.set_boolean(ALERTS_KEY, true);
  expect(!isShownByEvolution(), 'Evolution shows its reminders again');
  passMinutes(SNOOZE_MINUTES);
  expectNotifications('', 'After the snooze of another time');

  await setEnabled(false);
  remind(createEvent('Third', 10));
  // Logging out leaves the setting as the module had it.
  evolution.set_boolean('notify-enable-display', false);
  await setEnabled(true);
  expectNotifications('Third', 'After a reminder that came without the module');
  await setEnabled(false);
  expect(isShownByEvolution(), 'Without the module, Evolution shows no reminders');
}

async function opensTheCalendar() {
  const appSystem = Shell.AppSystem.get_default();
  const file = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'aurora-calendar']);
  const program = `sh -c 'echo "$*" > ${file}' sh`;
  const event = createEvent('Planning', 10);
  const date = GLib.DateTime.new_from_unix_local(event.start).format('%x %H:%M');
  try {
    for (const command of [`${program} %U`, `${program} --flatpak @@u %U @@`]) {
      appSystem.lookup_app = () => ({ app_info: { get_commandline: () => command } });
      const isFlatpak = command.includes('--flatpak');
      remind(event);
      dateMenu.menu.open({ animate: false });
      activate('Planning', 'Open Calendar');
      expect(!dateMenu.menu.isOpen, 'The menu stays open');
      expectNotifications('', 'After opening the calendar');

      await waitForFrame(() => GLib.file_test(file, GLib.FileTest.EXISTS), 'the calendar to open');
      const options = Shell.get_file_contents_utf8_sync(file).trim();
      GLib.unlink(file);
      const expected = `${isFlatpak ? '--flatpak ' : ''}--date ${date} --uuid test:Planning`;
      expect(options === expected, `The calendar gets "${options}", not "${expected}"`);
    }

    let launches = 0;
    appSystem.lookup_app = () => null;
    Gio.AppInfo.get_default_for_type = () => ({ launch: () => launches++ });
    remind(event);
    getNotifications()[0].activate();
    expect(launches === 1, 'Without GNOME Calendar, the default application does not open');
  } finally {
    delete appSystem.lookup_app;
    Gio.AppInfo.get_default_for_type = getDefaultApplication;
  }
}

async function givesTheClockBack() {
  const { _clockDisplay: clock } = dateMenu;
  const box = clock.get_parent();
  const parent = box.get_parent();
  const position = parent.get_children().indexOf(box);
  expect(box.get_children().indexOf(getPill()) === 1, 'The event is not after the clock');
  expect(!clock.has_style_class_name('clock'), 'The clock has a pill of its own');

  await setEnabled(false);
  expect(parent.get_children().indexOf(clock) === position, 'The clock is not where it was');
  expect(clock.has_style_class_name('clock'), 'The clock has lost its pill');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  // The delays add up to more than the time that the helper waits for a test.
  await Scripting.disableHelperAutoExit();
  await ensureOverviewHidden();
  settings.set_boolean('module-weather-clock', false);
  await server.start();
  await waitForFrame(() => server.requests > 0, 'the Shell to ask for events');

  await runScenarios(
    [
      tellsTheNextEvent,
      followsTheSettings,
      leavesTheShellItsEvents,
      showsReminders,
      snoozes,
      withdrawsReminders,
      announcesStarts,
      givesTheRemindersBack,
      opensTheCalendar,
      givesTheClockBack,
      tellsItForAMoment,
    ],
    async (scenario) => {
      await setEnabled(false);
      stopClock();
      await setEnabled(true);
      try {
        await scenario();
      } finally {
        dateMenu.menu.close({ animate: false });
        await setEnabled(false);
        server.setEvents([]);
        await waitForFrame(() => dateMenu._eventSource._events.size === 0, 'the events to go away');
        for (const key of [ALERTS_KEY, FORCE_REMINDERS_KEY, LOOKAHEAD_KEY, EXCLUDE_ALL_DAY_KEY])
          settings.reset(key);
        restoreClock();
      }
    },
  );
}
