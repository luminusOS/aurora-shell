import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { setMonitorScales } from '../support/displayConfig.js';
import {
  AWAY,
  createDock,
  getDock,
  getDocks,
  getEdge,
  isHidden,
  isShown,
  runDockScenarios,
  waitUntilHidden,
  waitUntilShown,
} from '../support/dock.js';
import {
  changeSettings,
  expect,
  getAuroraSettings,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../support/testUtils.js';
import { openWindow, showWorkspace } from '../support/windows.js';

const { layoutManager } = Main;

function expectDocks(indexes, description) {
  const actual = getDocks().map(({ monitorIndex }) => monitorIndex);
  expect(actual.join() === indexes.join(), `${description}: docks on ${actual}, not ${indexes}`);
}

async function choosesItsMonitors() {
  const { monitors, primaryIndex } = layoutManager;
  await createDock();
  expectDocks([primaryIndex], 'Usually');

  const row = [...monitors.keys()].sort((a, b) => monitors[a].x - monitors[b].x);
  expect(row.length === 3, `There are ${row.length} monitors`);
  for (const [position, indexes] of [
    ['bottom', [0, 1, 2]],
    ['left', [row[0]]],
    ['right', [row[2]]],
  ]) {
    await createDock({ 'dock-show-on-all-monitors': true, 'dock-position': position });
    expectDocks(indexes, `At the ${position} of all monitors`);
    for (const { container, monitorIndex } of getDocks()) {
      const [x, y] = [container.x + container.width / 2, container.y + container.height / 2];
      const { index: actual } = layoutManager.findMonitorForPoint(x, y);
      expect(actual === monitorIndex, `The dock of ${monitorIndex} is on ${actual}`);
    }
  }
}

async function followsTheMonitors() {
  await createDock({ 'dock-show-on-all-monitors': true, 'dock-intellihide': true });
  const docks = getDocks();
  for (const dock of docks) await waitUntilShown(dock, 'a free desktop');

  let blinks = 0;
  const id = global.stage.connect('before-paint', () => {
    if (!isShown(docks[0])) blinks++;
  });
  try {
    await setMonitorScales([1, 1]);
    expectDocks([0, 1], 'Without the last monitor');
    await setMonitorScales([1, 1, 1]);
    expectDocks([0, 1, 2], 'With the last monitor again');
    await waitUntilShown(getDock(2), 'its monitor');
  } finally {
    global.stage.disconnect(id);
    // Mutter aborts when a test moves a window to a monitor that is not there.
    if (layoutManager.monitors.length < 3) await setMonitorScales([1, 1, 1]);
  }
  const [first, second, third] = getDocks();
  expect(first === docks[0] && second === docks[1], 'Docks change although their monitors do not');
  expect(third !== docks[2], 'The dock of a monitor survives it');
  expect(blinks === 0, `The first dock blinks for ${blinks} frames`);
}

const showsARunningApplication = ({ dash }) =>
  dash._box.get_children().some(({ child }) => child?._dot?.visible);

async function sharesTheApplications() {
  await createDock({ 'dock-show-on-all-monitors': true, 'dock-always-show': true });
  const window = await openWindow();
  const waitForDocks = (indexes) =>
    waitForFrame(
      () =>
        getDocks()
          .filter(showsARunningApplication)
          .map(({ monitorIndex }) => monitorIndex)
          .join() === indexes.join(),
      `the application to be on the dock of ${indexes}`,
    );
  for (const index of [1, 2, layoutManager.primaryIndex]) {
    window.move_to_monitor(index);
    await waitForDocks([index]);
  }

  window.move_to_monitor(1);
  changeSettings({ 'dock-show-on-all-monitors': false });
  await waitForDocks([layoutManager.primaryIndex]);
}

async function reservesItsMonitor() {
  await createDock({ 'dock-show-on-all-monitors': true, 'dock-always-show': true });
  const window = await openWindow({ maximized: true });
  for (const { container, monitorIndex } of getDocks()) {
    window.move_to_monitor(monitorIndex);
    await waitForFrame(() => {
      const { y, height } = window.get_frame_rect();
      return window.get_monitor() === monitorIndex && y + height === container.y;
    }, `the window to end at the dock of monitor ${monitorIndex}`);
  }
}

async function reservesTheMonitorsThatRemain() {
  await createDock({ 'dock-show-on-all-monitors': true, 'dock-always-show': true });
  const expectRoom = async (description) => {
    await waitForLayout();
    await waitForLayout();
    for (const { container, monitorIndex } of getDocks()) {
      const { y, height } = layoutManager.getWorkAreaForMonitor(monitorIndex);
      expect(y + height === container.y, `Dock ${monitorIndex} has no room ${description}`);
    }
  };
  await expectRoom('at first');
  try {
    await setMonitorScales([1, 1]);
    await expectRoom('without the last monitor');
  } finally {
    await setMonitorScales([1, 1, 1]);
  }
  await expectRoom('with the last monitor again');
}

/** Wherever the focus is, a dock only gives way to the windows of its monitor. */
async function looksAtItsOwnWindows() {
  await createDock({ 'dock-show-on-all-monitors': true, 'dock-intellihide': true });
  const [first, second] = getDocks();
  const maximized = await openWindow({ maximized: true });
  maximized.move_to_monitor(first.monitorIndex);
  await waitUntilHidden(first, 'a maximized window');
  await waitUntilShown(second, 'a free monitor');

  const small = await openWindow();
  small.move_to_monitor(second.monitorIndex);
  await waitForFrame(
    () => small.has_focus() && small.get_monitor() === second.monitorIndex,
    'the focus on the other monitor',
  );
  // Until it moved, the small window made room for the dock.
  await waitUntilHidden(first, 'the maximized window alone');
  await waitForTiming(500, 'negative check: longer than the settle delay');
  expect(isHidden(first), 'The focus on another monitor brings the dock over a window');
  expect(isShown(second), 'A window away from the dock hides it');
}

async function opensOnEveryMonitor(input) {
  await openWindow();
  showWorkspace(1);
  try {
    await createDock({ 'dock-show-on-all-monitors': true });
    for (const dock of getDocks()) {
      const window = await openWindow();
      window.move_to_monitor(dock.monitorIndex);
      window.maximize();
      await input.moveTo(getEdge(dock));
      await waitUntilShown(dock, `the edge of monitor ${dock.monitorIndex}`);
      await waitForTiming(1800, 'grace period, after which only the pointer holds the dock');
      expect(
        getDocks().every((other) => (other === dock ? isShown(other) : isHidden(other))),
        `Another dock than the one of monitor ${dock.monitorIndex} shows`,
      );
      await input.moveTo(AWAY);
      await waitUntilHidden(dock, 'a pointer that leaves');
    }
  } finally {
    showWorkspace(0);
  }
}

async function keepsOneModeAtATime() {
  const settings = getAuroraSettings();
  const isOn = (key) => settings.get_boolean(key);
  for (const [key, other] of [
    ['dock-always-show', 'dock-intellihide'],
    ['dock-intellihide', 'dock-always-show'],
  ]) {
    await createDock({ [other]: true });
    changeSettings({ [key]: true });
    expect(isOn(key) && !isOn(other), `${other} survives ${key}`);
  }
  await createDock({ 'dock-always-show': true, 'dock-intellihide': true });
  expect(isOn('dock-always-show') && !isOn('dock-intellihide'), 'Both modes start together');
}

export function run() {
  return runDockScenarios([
    choosesItsMonitors,
    followsTheMonitors,
    sharesTheApplications,
    reservesItsMonitor,
    reservesTheMonitorsThatRemain,
    looksAtItsOwnWindows,
    opensOnEveryMonitor,
    keepsOneModeAtATime,
  ]);
}
