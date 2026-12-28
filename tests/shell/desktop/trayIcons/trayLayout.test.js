import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { getReachableCenter } from '../../support/input.js';
import {
  expect,
  waitForCondition,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../../support/testUtils.js';
import { addApplications, getTray, runTrayScenarios } from '../../support/tray.js';

/** More than there is room for in the panel. */
const MANY = 40;

function waitForExpansion(expansion) {
  const { _row: row } = getTray();
  return waitForCondition({
    evaluate: () => row.expansion === expansion,
    signals: [[row, 'notify::expansion']],
    description: `the tray to ${expansion ? 'expand' : 'collapse'}`,
  });
}

/** Whether only a part of an icon shows. */
function isCut(icon) {
  const extents = icon.get_transformed_extents();
  const [overlaps, visible] = getTray()._row.get_transformed_extents().intersection(extents);
  return overlaps && visible.get_width() < extents.get_width() - 1;
}

/** Where the icons that show begin and end, counting from the newest one. */
async function findShown(applications) {
  const icons = applications.map(({ icon }) => icon).reverse();
  await waitForFrame(() => icons.every((icon) => !icon.get_transition('scale-x')), 'the icons');
  await waitForLayout();
  expect(!icons.some(isCut), 'Only a part of an icon shows');
  const shown = icons.map((icon) => Boolean(getReachableCenter(icon)));
  const [first, last] = [shown.indexOf(true), shown.lastIndexOf(true)];
  expect(!shown.slice(first, last).includes(false), `There is a gap in ${shown}`);
  return [first, last];
}

async function expectShown(applications, expected, description) {
  const shown = await findShown(applications);
  expect(shown.join() === expected.join(), `${description}: shows ${shown} instead of ${expected}`);
}

function scroll(input, direction, steps) {
  for (let step = 0; step < steps; step++)
    input.pointer.notify_discrete_scroll(
      Clutter.CURRENT_TIME,
      Clutter.ScrollDirection[direction],
      Clutter.ScrollSource.WHEEL,
    );
  return waitForTiming(300, 'animation of the row');
}

async function chevronShowsAllIcons(input, settings) {
  const applications = await addApplications(6);
  const { _chevron: chevron } = getTray();
  await expectShown(applications, [0, 3], 'By default');
  await input.click(chevron);
  await waitForExpansion(1);
  await expectShown(applications, [0, 5], 'After a click');
  await input.click(chevron);
  await waitForExpansion(0);
  await expectShown(applications, [0, 3], 'After another click');

  settings.set_int('tray-icons-limit', 6);
  await expectShown(applications, [0, 5], 'With a higher limit');
  expect(!chevron.visible, 'There is a chevron, but no hidden icon');
}

async function manyIconsLeaveRoomInThePanel(input) {
  const applications = await addApplications(MANY);
  await input.click(getTray()._chevron);
  await waitForExpansion(1);
  const [first, last] = await findShown(applications);
  expect(first === 0 && last < MANY - 1, `Icons ${first} to ${last} fit in the panel`);
  const { quickSettings } = Main.panel.statusArea;
  expect(getReachableCenter(quickSettings), 'The tray pushed Quick Settings off the screen');

  await input.hover(applications.at(-1).icon);
  await scroll(input, 'DOWN', 1);
  await expectShown(applications, [1, last + 1], 'Scrolling down');
  await scroll(input, 'DOWN', MANY);
  await expectShown(applications, [MANY - 1 - last, MANY - 1], 'Scrolling to the end');
  await scroll(input, 'UP', 1);
  await expectShown(applications, [MANY - 2 - last, MANY - 2], 'Scrolling back');
  await scroll(input, 'UP', MANY);
  await expectShown(applications, [0, last], 'Scrolling to the beginning');
}

async function alertShowsAHiddenIcon(_input, settings) {
  settings.set_int('tray-icons-attention-timeout', 1);
  const applications = await addApplications(6);
  applications[0].client.setStatus('NeedsAttention');
  await waitForExpansion(1);
  await expectShown(applications, [0, 5], 'When the oldest icon asks for attention');
  await waitForExpansion(0);
}

async function alertDoesNotCloseWhatTheUserOpened(input, settings) {
  settings.set_int('tray-icons-attention-timeout', 1);
  const [{ client, icon }] = await addApplications(6);
  const { _chevron: chevron, _row: row } = getTray();
  await input.click(chevron);
  await waitForExpansion(1);
  client.setStatus('NeedsAttention');
  await waitForFrame(() => icon.needsAttention, 'the alert');
  await waitForTiming(1500, 'negative wait for the tray to collapse');
  expect(row.expansion === 1, 'The alert collapsed the tray');
}

async function keyboardReachesHiddenIcons(input, settings) {
  settings.set_int('tray-icons-limit', 2);
  const applications = await addApplications(5);
  const [{ client }] = applications;
  const stops = [getTray()._chevron, ...applications.map(({ icon }) => icon)];
  const walk = async (key, expected) => {
    for (const index of expected) {
      await input.press(key);
      const reached = stops.indexOf(global.stage.get_key_focus());
      expect(reached === index, `The focus is on the stop ${reached} instead of ${index}`);
    }
  };

  Main.panel.statusArea.quickSettings.grab_key_focus();
  await walk(Clutter.KEY_Left, [5, 4, 3, 2, 1]);
  await waitForTiming(300, 'animation of the row');
  await expectShown(applications, [3, 4], 'With the focus on the oldest icon');
  await input.press(Clutter.KEY_Return);
  const [call] = await client.waitForCalls(1);
  expect(call.startsWith('Activate'), `Return calls ${call}`);

  await walk(Clutter.KEY_Right, [2, 3, 4, 5]);
  await walk(Clutter.KEY_Left, [4, 3, 2, 1, 0]);
  const chevron = stops[0].get_accessible();
  const isExpanded = () => chevron.ref_state_set().contains_state(Atk.StateType.EXPANDED);
  expect(chevron.get_name() && !isExpanded(), 'A screen reader does not know what the chevron is');
  await input.press(Clutter.KEY_space);
  await waitForExpansion(1);
  expect(isExpanded(), 'A screen reader does not know that all icons are there');
  global.stage.set_key_focus(null);
}

/** What follows each scenario waits for the tray to be empty. */
async function iconsLeaveDuringAnimations() {
  await addApplications(MANY);
  // The pointer may miss the chevron, which moves with the tray.
  for (let click = 0; click < 5; click++) {
    getTray()._chevron.emit('clicked', Clutter.BUTTON_PRIMARY);
    await waitForLayout();
  }
  expect(getTray()._row.get_transition('expansion'), 'The tray is not moving');
}

export async function run() {
  await runTrayScenarios([
    chevronShowsAllIcons,
    manyIconsLeaveRoomInThePanel,
    alertShowsAHiddenIcon,
    alertDoesNotCloseWhatTheUserOpened,
    keyboardReachesHiddenIcons,
    iconsLeaveDuringAnimations,
  ]);
}
