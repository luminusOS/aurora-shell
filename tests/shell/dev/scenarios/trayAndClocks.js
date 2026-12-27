import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { expect, waitForFrame, waitForModuleState } from '../../support/testUtils.js';

export async function exerciseTrayIcons(devTool, tray) {
  const tool = devTool.tray;
  if (!tool) throw new Error('Tray Icons DevTool section not found');

  const firstId = tool.addRandomFakeIcon();
  const secondId = tool.addRandomFakeIcon();
  if (!firstId || !secondId) throw new Error('Tray Icons returned no fake item id');
  if (!tool.fakeItemIds.includes(firstId) || !tool.fakeItemIds.includes(secondId))
    throw new Error('Tray Icons did not track fake items after add');

  tool.toggleAttentionOnAll();
  if (!tray._state?.attentionIds?.has(firstId) || !tray._state?.attentionIds?.has(secondId))
    throw new Error('Tray Icons did not toggle fake item alerts on');

  tool.toggleAttentionOnAll();
  if (tray._state?.attentionIds?.has(firstId) || tray._state?.attentionIds?.has(secondId))
    throw new Error('Tray Icons did not toggle fake item alerts off');

  const removeMenuItem = tray._items
    ?.get(firstId)
    ?.trayItem?.menuItems?.find((item) => item.label === 'Remove Icon');
  if (!removeMenuItem) throw new Error(`Fake tray item "${firstId}" has no Remove Icon action`);

  removeMenuItem.action();
  await Scripting.waitLeisure();
  if (tool.fakeItemIds.includes(firstId))
    throw new Error(`Tray Icons still tracks "${firstId}" after menu removal`);

  tool.removeAllFakeIcons();
  await Scripting.waitLeisure();
  if (tool.fakeItemIds.length !== 0) throw new Error('Tray Icons still tracks fake items');
}

function getClockWidget(name) {
  const { _clockDisplay: clock } = Main.panel.statusArea.dateMenu;
  return clock
    .get_parent()
    .get_children()
    .find((child) => child.has_style_class_name(name));
}

export async function exerciseWeatherClock(runAction, settings) {
  settings.set_boolean('module-weather-clock', true);
  await waitForModuleState(settings, 'module-weather-clock', 'weather-clock', true);
  const widget = getClockWidget('aurora-weather-clock-widget');

  await runAction('weather-clock', 'Sunny');
  expect(widget.visible && widget.get_last_child().text === '24°', 'Sunny shows no weather');
  await runAction('weather-clock', 'Unavailable');
  expect(!widget.visible, 'Unavailable leaves the weather in the panel');
  await runAction('weather-clock', 'Clear Fake');

  settings.set_boolean('module-weather-clock', false);
}

export async function exerciseCalendarReminders(runAction, settings) {
  settings.set_boolean('module-calendar-reminders', true);
  await waitForModuleState(settings, 'module-calendar-reminders', 'calendar-reminders', true);
  const { menu } = Main.panel.statusArea.dateMenu;
  const widget = getClockWidget('aurora-calendar-reminders-widget');
  const countNotifications = () =>
    Main.messageTray
      .getSources()
      .filter(({ title }) => title === 'Calendar Reminders')
      .reduce((count, { notifications }) => count + notifications.length, 0);

  await runAction('calendar-reminders', 'Add Now');
  await waitForFrame(() => countNotifications() === 1, 'the reminder of the event');
  await waitForFrame(() => widget.visible, 'the event to show beside the clock');
  await runAction('calendar-reminders', 'Clear Fake');
  await waitForFrame(() => !widget.visible, 'the event to leave the clock');
  expect(countNotifications() === 0, 'Clear Fake leaves the reminder');

  await runAction('calendar-reminders', 'With Reminder');
  await runAction('calendar-reminders', 'Add Soon');
  await waitForFrame(() => widget.visible, 'the next event to show beside the clock');
  expect(countNotifications() === 0, 'An event without a reminder notifies');
  await runAction('calendar-reminders', 'Trigger Alert');
  expect(countNotifications() === 1, 'Trigger Alert shows no reminder');
  await runAction('calendar-reminders', 'Open Calendar');
  expect(menu.isOpen, 'Open Calendar does not open the menu');
  menu.close({ animate: false });

  await runAction('calendar-reminders', 'With Reminder');
  await runAction('calendar-reminders', 'Clear Fake');
  settings.set_boolean('module-calendar-reminders', false);
}
