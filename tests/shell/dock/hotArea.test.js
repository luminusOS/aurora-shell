import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import { AppIcon } from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { dragFromApplication, FAVORITE, runDockScenarios } from '../support/dock.js';
import {
  changeSettings,
  expect,
  importAurora,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../support/testUtils.js';
import { openWindow } from '../support/windows.js';

const { primaryMonitor: monitor } = Main.layoutManager;
const CENTER = [monitor.x + monitor.width / 2, monitor.y + monitor.height / 2];
const EDGE = [monitor.x, CENTER[1]];

let hotArea = null;
let requests = 0;

async function expectRequests(expected, description, duration = 400) {
  await waitForTiming(duration, 'dwell of the edge');
  expect(requests === expected, `${description}: ${requests} requests instead of ${expected}`);
  requests = 0;
}

async function expectNextArrivalToWork({ moveTo }, description) {
  await expectRequests(0, description);
  await moveTo(CENTER);
  await moveTo(EDGE);
  await expectRequests(1, `${description}, after coming back`);
}

async function waitsForThePointerToRest({ moveTo }) {
  await moveTo(EDGE);
  await expectRequests(1, 'Resting on the edge');
  await expectRequests(0, 'Remaining on the edge');
  await moveTo(CENTER);
  await moveTo(EDGE);
  await moveTo(CENTER);
  await expectRequests(0, 'Crossing the edge');
}

async function ignoresScrolling(input) {
  await input.moveTo(EDGE);
  input.pointer.notify_discrete_scroll(
    GLib.get_monotonic_time(),
    Clutter.ScrollDirection.UP,
    Clutter.ScrollSource.WHEEL,
  );
  await expectNextArrivalToWork(input, 'Scrolling on the edge');
}

async function ignoresDragsInWindows(input) {
  await openWindow({ width: 640, height: 400 });
  input.setButton('PRESSED');
  await input.moveTo(EDGE);
  await expectRequests(0, 'Holding a drag that started in a window');
  input.setButton('RELEASED');
  await expectNextArrivalToWork(input, 'Ending the drag');
}

async function ignoresMovedWindows(input) {
  const window = await openWindow({ width: 640, height: 400 });
  input.setButton('PRESSED');
  // By the time the motion arrives so has the press, which would otherwise end the move.
  await input.moveTo([CENTER[0] + 10, CENTER[1]]);
  window.begin_grab_op(
    Meta.GrabOp.MOVING,
    global.stage.context.get_backend().get_pointer_sprite(global.stage),
    Clutter.CURRENT_TIME,
    null,
  );
  await input.moveTo(EDGE);
  await expectRequests(0, 'Moving a window');
  expect(global.display.is_grabbed(), 'The window was dropped too early');
  input.setButton('RELEASED');
  await waitForFrame(() => !global.display.is_grabbed(), 'the window to be dropped');
  await expectNextArrivalToWork(input, 'Dropping the window');
}

/** Other monitors or panels may bring the edge to the pointer. */
async function ignoresAPointerThatIsThere(input) {
  await input.moveTo(CENTER);
  hotArea.setArea({ ...monitor, x: CENTER[0] });
  await expectRequests(0, 'Moving the area to the pointer');
  await input.moveTo(EDGE);
  hotArea.setArea(monitor);
  await expectNextArrivalToWork(input, 'Moving it once more');
}

async function waitsForAnArrivalOnceEnabled(input) {
  hotArea.setEnabled(false);
  await input.moveTo(EDGE);
  await expectRequests(0, 'Resting on a disabled area');
  hotArea.setEnabled(true);
  hotArea.queue_relayout();
  await expectNextArrivalToWork(input, 'Enabling the area under the pointer');

  await input.moveTo(CENTER);
  hotArea.setEnabled(false);
  hotArea.setEnabled(true);
  await input.moveTo(EDGE);
  await expectRequests(1, 'First arrival after enabling the area');
}

async function waitsForDragsToRest() {
  const file = dragFromApplication();
  try {
    file.moveTo(CENTER);
    await expectRequests(0, 'Holding a file away from the edge', 1000);
    file.moveTo(EDGE);
    file.moveTo(CENTER);
    await expectRequests(0, 'Going past the edge', 1000);
    file.moveTo(EDGE);
    await expectRequests(0, 'Holding a file for a while', 600);
    file.moveTo([EDGE[0], EDGE[1] + 10]);
    await expectRequests(1, 'Holding a file on the edge');

    hotArea.setEnabled(false);
    file.moveTo(EDGE);
    await expectRequests(0, 'Holding a file on a disabled area', 1000);
  } finally {
    file.end();
  }
}

async function forgetsDragsThatEnd(input) {
  const file = dragFromApplication();
  file.moveTo(EDGE);
  file.end();
  await expectRequests(0, 'Dropping a file on the edge', 1000);

  const icon = new AppIcon(Shell.AppSystem.get_default().lookup_app(FAVORITE));
  icon.set_position(300, 300);
  Main.uiGroup.add_child(icon);
  try {
    await input.pickUp(icon);
    await input.moveTo([400, 300]);
    await input.moveTo(EDGE);
    input.setButton('RELEASED');
    await expectRequests(0, 'Dropping an icon on the edge', 1000);
    await expectNextArrivalToWork(input, 'Leaving the icon there');
  } finally {
    icon.destroy();
  }
}

/** Gives the scenario a hot area at the left of the monitor, without a dock. */
async function withHotArea(scenario, input) {
  const { DockHotArea } = await importAurora('dock/hotArea.js');
  const { LifecycleScope } = await importAurora('core/lifecycleScope.js');
  const scope = new LifecycleScope();
  changeSettings({ 'module-dock': false });
  await input.moveTo(CENTER);
  requests = 0;
  hotArea = new DockHotArea(scope, 'left', () => true);
  hotArea.setArea(monitor);
  hotArea.connect('triggered', () => requests++);
  Main.layoutManager.addChrome(hotArea);
  await waitForLayout();
  try {
    await scenario(input);
  } finally {
    scope.dispose();
    hotArea.destroy();
  }
}

export function run() {
  return runDockScenarios(
    [
      waitsForThePointerToRest,
      ignoresScrolling,
      ignoresDragsInWindows,
      ignoresMovedWindows,
      waitsForAnArrivalOnceEnabled,
      ignoresAPointerThatIsThere,
      waitsForDragsToRest,
      forgetsDragsThatEnd,
    ].map((scenario) =>
      Object.defineProperty((input) => withHotArea(scenario, input), 'name', {
        value: scenario.name,
      }),
    ),
  );
}
