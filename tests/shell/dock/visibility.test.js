import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { AppIcon } from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  AWAY,
  createDock,
  dragFromApplication,
  FAVORITE,
  getAppIcon,
  getDock,
  getEdge,
  isHidden,
  isShown,
  listApplications,
  runDockScenarios,
  waitForIcons,
  waitUntilHidden,
  waitUntilShown,
} from '../support/dock.js';
import {
  changeSettings,
  expect,
  getAuroraModule,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../support/testUtils.js';
import { openWindow } from '../support/windows.js';

const { display } = global;

async function reveal(dock, input) {
  await input.moveTo(AWAY);
  await input.moveTo(getEdge(dock));
  await waitUntilShown(dock, 'a pointer at the edge');
}

const reaches = (dock, [x, y]) =>
  dock.container.contains(global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y));

async function opensAtTheEdge(input) {
  const dock = await createDock();
  const edge = getEdge(dock);
  expect(isHidden(dock), 'A dock without use shows');
  expect(!dock.dash._unredirectInhibitor.inhibited, 'The hidden dock slows windows down');

  await reveal(dock, input);
  expect(!dock.hotArea.reactive && reaches(dock, edge), 'The edge takes the input of the dock');
  expect(dock.dash._unredirectInhibitor.inhibited, 'Windows may be drawn over the dock');
  await waitForTiming(1800, 'grace period, after which only the pointer holds the dock');
  expect(isShown(dock), 'It hides under the pointer');

  await input.moveTo(AWAY);
  await waitUntilHidden(dock, 'a pointer that leaves');
  expect(dock.hotArea.reactive && !reaches(dock, edge), 'The hidden dock takes input');
  await reveal(dock, input);
}

async function waitsForThePointer(input) {
  const dock = await createDock();
  await reveal(dock, input);
  await input.moveTo(AWAY);
  await waitForTiming(700, 'grace period, which has not ended yet');
  expect(isShown(dock), 'It leaves the pointer no time');
  await waitUntilHidden(dock, 'the end of the grace period');
}

async function staysWithItsMenu(input) {
  const dock = await createDock();
  await reveal(dock, input);
  const icon = getAppIcon(dock);
  await input.click(icon, Clutter.BUTTON_SECONDARY);
  await waitForFrame(() => icon._menu?.isOpen, 'the menu of the application');
  await input.moveTo(AWAY);
  await waitForTiming(2000, 'negative check: longer than the grace period');
  expect(isShown(dock), 'It hides below its menu');
  await input.press(Clutter.KEY_Escape);
  await waitUntilHidden(dock, 'the end of the menu');
}

async function staysWithADraggedIcon(input) {
  const dock = await createDock();
  await reveal(dock, input);
  let isDragging = false;
  const ids = [
    Main.overview.connect('item-drag-begin', () => (isDragging = true)),
    Main.overview.connect('item-drag-end', () => (isDragging = false)),
  ];
  try {
    for (const end of ['drop', 'cancel']) {
      await input.pickUp(getAppIcon(dock));
      await input.moveTo([AWAY[0] + 100, AWAY[1]]);
      await input.moveTo(AWAY);
      expect(isDragging, 'The icon does not move');
      await waitForTiming(2000, 'negative check: longer than the grace period');
      expect(isShown(dock), 'It hides while its icon is moved');
      if (end === 'cancel') await input.press(Clutter.KEY_Escape);
      else input.setButton('RELEASED');
      await waitForFrame(() => !isDragging, `the ${end} of the icon`);
      if (end === 'cancel') input.setButton('RELEASED');
      await waitUntilHidden(dock, `the ${end} of the icon`);
      if (end === 'drop') await reveal(dock, input);
    }
  } finally {
    for (const id of ids) Main.overview.disconnect(id);
  }
}

/** The monitors may change, or the screen lock, before the user drops the icon. */
async function forgetsTheDragOfAnIcon(input) {
  const { dash } = await createDock({ 'dock-always-show': true });
  await input.pickUp(getAppIcon({ dash }));
  await input.moveTo([AWAY[0] + 100, AWAY[1]]);
  let motions = 0;
  dash._dragMonitor.dragMotion = () => {
    motions++;
    return DND.DragMotionResult.CONTINUE;
  };
  try {
    await input.moveTo(AWAY);
    await waitForFrame(() => motions > 0, 'the dash to follow the icon');
    await createDock({ 'dock-always-show': true });
    motions = 0;
    await input.moveTo([AWAY[0] + 100, AWAY[1]]);
    await waitForTiming(100, 'negative check: longer than a motion takes');
    expect(motions === 0, 'A dash that is gone follows the icon');
  } finally {
    input.setButton('RELEASED');
  }
}

/** Clients that take the pointer or change their fullscreen state swallow its crossing events. */
async function noticesALostPointer(input) {
  const dock = await createDock();
  await reveal(dock, input);
  await waitForTiming(1800, 'grace period');
  global.get_pointer = () => [...AWAY, 0];
  try {
    await waitUntilHidden(dock, 'a pointer that left unseen');
  } finally {
    delete global.get_pointer;
  }
}

async function makesWayForWindows(input) {
  const dock = await createDock({ 'dock-intellihide': true });
  expect(isHidden(dock), 'It shows before it knows the windows');
  await waitUntilShown(dock, 'a free desktop');

  const window = await openWindow({ maximized: true });
  await waitUntilHidden(dock, 'a maximized window');
  await reveal(dock, input);
  await input.moveTo(AWAY);
  await waitUntilHidden(dock, 'the maximized window again');
  window.unmaximize();
  window.move_frame(true, 400, 100);
  await waitUntilShown(dock, 'a window that leaves');

  await input.moveTo(getEdge(dock));
  window.maximize();
  await waitForTiming(1000, 'negative check: longer than the settle delay');
  expect(isShown(dock), 'A window hides it under the pointer');
  await input.moveTo(AWAY);
  await waitUntilHidden(dock, 'a pointer that leaves the maximized window');
}

async function makesWayWhenItGrows() {
  const dock = await createDock({ 'dock-intellihide': true });
  await waitUntilShown(dock, 'a free desktop');
  const window = await openWindow({ width: 200, height: 200 });
  await waitForFrame(() => dock.dash._separator, 'the icon of the window');
  await waitForIcons(dock);
  await waitForLayout();
  const { width, height } = window.get_frame_rect();
  window.move_frame(true, dock.container.x - width - 10, global.stage.height - height);
  await waitForTiming(500, 'negative check: longer than the settle delay');
  expect(isShown(dock), 'It hides for a window beside it');
  global.settings.set_strv('favorite-apps', [FAVORITE, ...listApplications(8)]);
  try {
    await waitUntilHidden(dock, 'its new icons');
  } finally {
    global.settings.set_strv('favorite-apps', [FAVORITE]);
  }
}

async function doesNotBlinkOverWindows() {
  await createDock({ 'dock-intellihide': true });
  await openWindow({ maximized: true });
  let blinks = 0;
  const id = global.stage.connect('before-paint', () => {
    if (!isHidden(getDock())) blinks++;
  });
  try {
    await waitUntilHidden(getDock(), 'the window');
    blinks = 0;
    changeSettings({ 'dock-position': 'left' });
    await waitForFrame(() => getDock().options.position === 'left', 'another dock');
    await waitForTiming(1000, 'negative check: longer than the settle delay');
    Main.layoutManager.emit('monitors-changed');
    await waitForTiming(1000, 'negative check: longer than the settle delay');
  } finally {
    global.stage.disconnect(id);
  }
  expect(blinks === 0, `A new dock shows over the window for ${blinks} frames`);
}

async function hidesWhenTheFocusMoves(input) {
  const dock = await createDock({ 'dock-intellihide': true });
  const first = await openWindow({ maximized: true });
  await openWindow({ maximized: true });
  await waitUntilHidden(dock, 'the windows');
  await reveal(dock, input);
  await input.moveTo(AWAY);
  const revealed = Date.now();
  Main.activateWindow(first);
  await waitUntilHidden(dock, 'the focus on another window');
  const elapsed = Date.now() - revealed;
  expect(elapsed < 1000, `It takes the whole grace period, ${elapsed} ms`);
}

async function staysOnceTheWindowsLeave(input) {
  const dock = await createDock({ 'dock-intellihide': true });
  const window = await openWindow({ maximized: true });
  await waitUntilHidden(dock, 'the window');
  await reveal(dock, input);
  await waitForTiming(1600, 'grace period, after which only the pointer holds the dock');
  window.minimize();
  await waitForFrame(() => !dock.intellihide.isBlocked, 'a free desktop');
  await input.moveTo(AWAY);
  await waitForTiming(500, 'negative check: longer than the animation');
  expect(isShown(dock), 'It hides on a free desktop');
}

async function leavesFullscreenWindowsAlone() {
  let dock = await createDock({ 'dock-always-show': true });
  const window = await openWindow();
  await waitUntilShown(dock, 'its mode');
  window.make_fullscreen();
  await waitUntilHidden(dock, 'the fullscreen window');

  Main.overview.show();
  await waitForFrame(() => !Main.overview.animationInProgress, 'the overview');
  Main.overview.hide();
  await waitForFrame(() => !Main.overview.visible, 'the overview to close');
  await waitForTiming(500, 'negative check: longer than the animation');
  expect(isHidden(dock), 'It covers the window after the overview');

  // Unlocking the screen creates another one too.
  dock = await createDock({ 'dock-always-show': true });
  await waitForTiming(500, 'negative check: longer than the animation');
  expect(isHidden(dock), 'A new one covers the window');
  window.unmake_fullscreen();
  await waitUntilShown(dock, 'the end of fullscreen');
}

/** Intellihide takes a moment to notice the window, and the Shell hides the dock in the meantime. */
async function doesNotBlinkOverFullscreenWindows() {
  const dock = await createDock({ 'dock-intellihide': true });
  await waitUntilShown(dock, 'a free desktop');
  const window = await openWindow({ width: 640, height: 200 });
  let blinks = 0;
  const id = global.stage.connect('before-paint', () => {
    if (display.get_monitor_in_fullscreen(dock.monitorIndex) && dock.dash.mapped) blinks++;
  });
  try {
    window.make_fullscreen();
    await waitUntilHidden(dock, 'the fullscreen window');
    await waitForTiming(600, 'negative check: longer than the settle delay and the animation');
  } finally {
    global.stage.disconnect(id);
  }
  expect(blinks === 0, `The dock covers the window for ${blinks} frames`);
}

async function ignoresAPointerLeftAtTheEdge(input) {
  await input.moveTo(getEdge(await createDock()));
  const dock = await createDock();
  await waitForTiming(500, 'negative check: longer than the dwell of the edge');
  expect(isHidden(dock), 'A new dock opens for a pointer that was already there');

  await reveal(dock, input);
  await input.moveTo(AWAY);
  await waitUntilHidden(dock, 'a pointer that leaves');
  const window = await openWindow();
  window.make_fullscreen();
  await waitForFrame(() => display.get_monitor_in_fullscreen(dock.monitorIndex), 'fullscreen');
  await input.moveTo(getEdge(dock));
  window.unmake_fullscreen();
  await waitForFrame(() => !display.get_monitor_in_fullscreen(dock.monitorIndex), 'the desktop');
  await waitForTiming(500, 'negative check: longer than the dwell of the edge');
  expect(isHidden(dock), 'It opens for the pointer of the fullscreen window');
  await reveal(dock, input);
}

async function opensForWhatItTakes(input) {
  const dock = await createDock();
  const app = Shell.AppSystem.get_default().lookup_app(FAVORITE);
  const stranger = new St.Button({ style: 'width: 64px; height: 64px;' });
  DND.makeDraggable(stranger, {});
  for (const [source, isTaken] of [
    [stranger, false],
    [new AppIcon(app), true],
  ]) {
    source.set_position(300, 300);
    Main.uiGroup.add_child(source);
    try {
      await input.pickUp(source);
      await input.moveTo([400, 200]);
      await input.moveTo(getEdge(dock));
      await waitForTiming(500, 'dwell of a drag, which has not ended yet');
      expect(isHidden(dock), 'It opens for a drag that goes past');
      if (isTaken) await waitUntilShown(dock, 'a drag at the edge');
      else await waitForTiming(1000, 'negative check: longer than the dwell of a drag');
      expect(isShown(dock) === isTaken, 'It opens for something that it does not take');
      await input.moveTo(AWAY);
      input.setButton('RELEASED');
      await waitUntilHidden(dock, 'the end of the drag');
    } finally {
      source.destroy();
    }
  }
}

async function opensForDraggedFiles(input) {
  const dock = await createDock();
  const file = dragFromApplication();
  try {
    const { x, y } = getAppIcon(dock).get_transformed_extents().get_center();
    file.moveTo([400, 200]);
    file.moveTo(getEdge(dock));
    await waitUntilShown(dock, 'a file at the edge');
    file.moveTo([x, y]);
  } finally {
    file.end();
  }
  await input.moveTo(AWAY);
  await waitUntilHidden(dock, 'the end of the drag');
}

async function animatesOnlyOnce() {
  const dock = await createDock();
  const { dash, visibility } = dock;
  await waitForFrame(() => {
    visibility.show();
    return isShown(dock);
  }, 'an animation that does not start again at each request');
  expect(dash.opacity === 255, 'It is not opaque');

  visibility.hide();
  visibility.show();
  await waitForTiming(500, 'negative check: longer than the animation');
  expect(isShown(dock), 'It does not come back after it started to hide');
}

/** At the end of the session, no one calls the methods of the dock. */
async function endsWithTheInterface(input) {
  for (const settings of [{}, { 'dock-intellihide': true }, { 'dock-always-show': true }]) {
    const dock = await createDock(settings);
    if (dock.hotArea) await reveal(dock, input);
    dock.container.destroy();
    expect(getAuroraModule('dock').docks.length === 0, 'The module keeps a dock without actors');
    display.emit('workareas-changed');
    display.emit('restacked');
    Main.overview.show();
    await waitForFrame(() => !Main.overview.animationInProgress, 'the overview');
    Main.overview.hide();
    await waitForFrame(() => !Main.overview.visible, 'the overview to close');
    await waitForTiming(1600, 'negative check: longer than every delay of the dock');
    await input.moveTo(AWAY);
  }
}

export function run() {
  return runDockScenarios([
    opensAtTheEdge,
    waitsForThePointer,
    staysWithItsMenu,
    staysWithADraggedIcon,
    forgetsTheDragOfAnIcon,
    noticesALostPointer,
    makesWayForWindows,
    makesWayWhenItGrows,
    doesNotBlinkOverWindows,
    hidesWhenTheFocusMoves,
    staysOnceTheWindowsLeave,
    leavesFullscreenWindowsAlone,
    doesNotBlinkOverFullscreenWindows,
    ignoresAPointerLeftAtTheEdge,
    opensForWhatItTakes,
    opensForDraggedFiles,
    animatesOnlyOnce,
    endsWithTheInterface,
  ]);
}
