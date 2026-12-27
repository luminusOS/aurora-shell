import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { runDockScenarios } from '../support/dock.js';
import {
  changeSettings,
  ensureOverviewHidden,
  expect,
  importAurora,
  waitForCondition,
  waitForFrame,
  waitForTiming,
} from '../support/testUtils.js';
import { openWindow, showWorkspace } from '../support/windows.js';

const { primaryMonitor: monitor, primaryIndex } = Main.layoutManager;
const CENTER_X = monitor.x + monitor.width / 2;
const BOTTOM = monitor.y + monitor.height;
const PLACE = { x: CENTER_X - 200, y: BOTTOM - 70, width: 400, height: 70 };

const moveAway = (window) => window.move_resize_frame(true, CENTER_X - 150, 60, 300, 200);
const moveOver = (window) => window.move_resize_frame(true, CENTER_X - 150, BOTTOM - 210, 300, 200);

/** The intellihide of a dock at that place, which does not exist. */
let intellihide = null;
let changes = 0;

function expectState(isBlocked, expectedChanges, description) {
  const actual = `${changes} changes to ${intellihide.isBlocked ? 'blocked' : 'free'}`;
  const expected = `${expectedChanges} changes to ${isBlocked ? 'blocked' : 'free'}`;
  expect(actual === expected, `${description}: ${actual} instead of ${expected}`);
  changes = 0;
}

async function expectChange(isBlocked, description) {
  await waitForCondition({
    evaluate: () => changes > 0,
    signals: [[intellihide, 'changed']],
    description: `${description} to leave the dock ${isBlocked ? 'blocked' : 'free'}`,
  });
  await waitForTiming(300, 'settle delay of a second change');
  expectState(isBlocked, 1, description);
}

async function expectNoChange(isBlocked, description) {
  await waitForTiming(400, 'settle delay of an unwanted change');
  expectState(isBlocked, 0, description);
}

const expectBlocked = (description) => expectChange(true, description);
const expectFree = (description) => expectChange(false, description);

async function followsAWindow() {
  expect(intellihide.isBlocked, 'It starts before it knows the windows');
  await expectFree('An empty desktop');
  const window = await openWindow();
  moveAway(window);
  await expectNoChange(false, 'A window away from the dock');
  window.move_resize_frame(true, CENTER_X - 150, 60, 300, BOTTOM - 60);
  await expectBlocked('A window that grows over the dock');
  moveAway(window);
  await expectFree('A window that leaves the dock');
  moveOver(window);
  await expectBlocked('A window that moves over the dock');
  window.minimize();
  await expectFree('A minimized window');
  window.unminimize();
  await expectBlocked('A restored window');
  intellihide.setPlace({ ...PLACE, x: 0, width: 200 });
  await expectFree('A dock that moves away');
  intellihide.setPlace({ ...PLACE });
  await expectBlocked('A dock that moves back');
  intellihide.setPlace({ ...PLACE });
  await expectNoChange(true, 'A dock that stays');
}

async function followsTheWorkspaces() {
  await expectFree('An empty desktop');
  const window = await openWindow();
  moveOver(window);
  await expectBlocked('A window over the dock');
  showWorkspace(1);
  await expectFree('Another workspace');
  window.stick();
  await expectBlocked('A window on all workspaces');
  window.unstick();
  window.change_workspace_by_index(0, false);
  await expectFree('A window sent to another workspace');
  showWorkspace(0);
  await expectBlocked('The workspace of the window');
}

/** A window that opens or moves goes through frames that it does not keep. */
async function ignoresPassingFrames() {
  await expectFree('An empty desktop');
  const window = await openWindow();
  moveOver(window);
  await expectBlocked('A window over the dock');
  moveAway(window);
  await waitForTiming(60, 'settle delay, which has not ended yet');
  moveOver(window);
  await expectNoChange(true, 'A window that comes back at once');
  intellihide.refresh();
  expectState(true, 0, 'Refreshing the same state');
  moveAway(window);
  await waitForTiming(60, 'settle delay, which has not ended yet');
  intellihide.refresh();
  expectState(false, 1, 'Refreshing a new state');
  await expectNoChange(false, 'A state that is already known');
}

/** The overview shows no window at its place, so only what comes after it counts. */
async function waitsForTheOverviewToClose() {
  await expectFree('An empty desktop');
  const window = await openWindow();
  moveAway(window);
  await expectNoChange(false, 'A window away from the dock');
  Main.overview.show();
  await waitForFrame(() => !Main.overview.animationInProgress, 'the overview to open');
  moveOver(window);
  await expectNoChange(false, 'A window that moves in the overview');
  await ensureOverviewHidden();
  intellihide.refresh();
  expectState(true, 1, 'The desktop after the overview');
}

async function followsTheTopmostWindow() {
  await expectFree('An empty desktop');
  const window = await openWindow();
  moveAway(window);
  window.make_fullscreen();
  await expectBlocked('A fullscreen window');
  window.unmake_fullscreen();
  await expectFree('A window that leaves fullscreen');

  const maximized = await openWindow({ maximized: true });
  await expectBlocked('A maximized window');
  Main.activateWindow(window);
  await expectFree('A small window over a maximized one');
  maximized.raise();
  await expectNoChange(false, 'A maximized window raised without the focus');
  maximized.focus(global.get_current_time());
  await expectBlocked('The focus on a maximized window');
  global.display.unset_input_focus(global.get_current_time());
  await expectChange(true, 'A desktop without focus');
  window.raise();
  await expectFree('A small window raised without the focus');
  window.minimize();
  await expectBlocked('A small window minimized without the focus');
}

/** Extensions put icons on the desktop with a window that covers the monitor. */
async function ignoresTheDesktop() {
  await expectFree('An empty desktop');
  const window = await openWindow({ maximized: true });
  await expectBlocked('A maximized window');
  window.set_type(Meta.WindowType.DESKTOP);
  await expectFree('A window that becomes the desktop');
}

/** A dock that is shown over windows hides when the user goes on with another one. */
async function tellsWhenTheFocusMoves() {
  await expectFree('An empty desktop');
  const first = await openWindow({ maximized: true });
  await expectBlocked('A maximized window');
  const second = await openWindow({ maximized: true });
  await expectBlocked('Another maximized window');
  for (const window of [first, second]) {
    Main.activateWindow(window);
    await expectBlocked('The focus on another maximized window');
    Main.activateWindow(window);
    await expectNoChange(true, 'The focus on the same window');
  }
  first.delete(global.get_current_time());
  await expectNoChange(true, 'Closing the window behind');
  second.delete(global.get_current_time());
  await expectFree('Closing the last window');
}

async function followsTheKeyboard() {
  await expectFree('An empty desktop');
  const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.a11y.applications' });
  settings.set_boolean('screen-keyboard-enabled', true);
  try {
    Main.keyboard.open(primaryIndex);
    await expectBlocked('The screen keyboard');
    Main.keyboard.close();
    await expectFree('A closed screen keyboard');
  } finally {
    settings.reset('screen-keyboard-enabled');
  }
}

async function checksOncePerFrame() {
  await expectFree('An empty desktop');
  const window = await openWindow();
  let reads = 0;
  const countRead = () => {
    reads++;
    return Object.getPrototypeOf(window).get_frame_rect.call(window);
  };
  window.get_frame_rect = countRead;
  try {
    for (let index = 0; index < 1000; index++)
      window.emit(index % 2 ? 'position-changed' : 'size-changed');
    await waitForTiming(300, 'negative check: many frames');
  } finally {
    delete window.get_frame_rect;
  }
  expect(reads === 1, `A thousand changes at once make it read the window ${reads} times`);
}

async function withIntellihide(scenario) {
  const { DockIntellihide } = await importAurora('dock/intellihide.js');
  const { LifecycleScope } = await importAurora('core/lifecycleScope.js');
  const scope = new LifecycleScope();
  changeSettings({ 'module-dock': false });
  changes = 0;
  intellihide = new DockIntellihide(scope, primaryIndex, PLACE);
  intellihide.connect('changed', () => changes++);
  try {
    await scenario();
    changes = 0;
  } finally {
    scope.dispose();
    showWorkspace(0);
  }
  moveOver(await openWindow());
  await waitForTiming(400, 'negative check: longer than the settle delay');
  expect(changes === 0, 'It goes on after its dock');
}

export function run() {
  return runDockScenarios(
    [
      followsAWindow,
      followsTheWorkspaces,
      ignoresPassingFrames,
      waitsForTheOverviewToClose,
      followsTheTopmostWindow,
      ignoresTheDesktop,
      tellsWhenTheFocusMoves,
      followsTheKeyboard,
      checksOncePerFrame,
    ].map((scenario) =>
      Object.defineProperty(() => withIntellihide(scenario), 'name', { value: scenario.name }),
    ),
  );
}
