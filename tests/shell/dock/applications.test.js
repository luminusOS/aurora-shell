import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  APPLICATION,
  AWAY,
  createDock,
  dragFromApplication,
  FAVORITE,
  getAppIcon,
  isShown,
  runDockScenarios,
  waitForIcons,
  waitUntilHidden,
  waitUntilShown,
} from '../support/dock.js';
import { openClientWindow } from '../support/testClient.js';
import {
  changeSettings,
  expect,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../support/testUtils.js';
import { openWindow, showWorkspace } from '../support/windows.js';

const MENU_TYPES = [Meta.WindowType.DROPDOWN_MENU, Meta.WindowType.POPUP_MENU];
/** With this height, a menu goes from the window of the test to a dock at the bottom. */
const TALL = 130;

/** Opens windows of an application, and closes them after a scenario. */
function withWindows(count, scenario, settings = { 'dock-always-show': true }) {
  const run = async (input) => {
    const clients = [];
    try {
      for (let index = 0; index < count; index++)
        clients.push(
          await openClientWindow({ appId: APPLICATION.replace('.desktop', ''), title: 'Window' }),
        );
      const dock = await createDock(settings);
      const icon = await waitForFrame(() => getAppIcon(dock, APPLICATION), 'the application');
      await waitForIcons(dock);
      await scenario({ input, dock, icon, windows: clients.map(({ window }) => window) });
    } finally {
      for (const { process } of clients) process.force_exit();
      showWorkspace(0);
    }
  };
  return Object.defineProperty(run, 'name', { value: scenario.name });
}

/** Counts the calls of a method of an application, which does not run then. */
function countCalls(app, method) {
  const calls = { count: 0, restore: () => delete app[method] };
  app[method] = () => calls.count++;
  return calls;
}

async function addsApplicationsAtTheEnd({ dock, icon }) {
  const window = await openWindow();
  const getIcons = () => dock.dash._box.get_children().flatMap(({ child }) => child?.app || []);
  const isLast = () => getIcons().at(-1).get_windows().includes(window);
  await waitForFrame(() => getIcons().length === 3, 'the icon of another application');
  expect(isLast(), 'The new application is not the last one');
  dock.refresh();
  expect(isLast() && getAppIcon(dock, APPLICATION) === icon, 'The other icons are not the same');
}

async function goesThroughTheWindows({ input, icon, windows }) {
  const [first, second, third] = windows;
  const other = await openWindow();
  await waitForFrame(() => other.has_focus(), 'the other application');
  for (const [window, description] of [
    [third, 'the last window'],
    [second, 'the second window'],
    [first, 'the first window'],
    [third, 'the last window again'],
  ]) {
    await input.click(icon);
    await waitForFrame(() => window.has_focus(), description);
  }
  Main.activateWindow(second);
  await waitForFrame(() => second.has_focus(), 'a window chosen elsewhere');
  await input.click(icon);
  await waitForFrame(() => third.has_focus(), 'the window used before it');
  first.hide_from_window_list();
  await input.click(icon);
  await waitForFrame(() => second.has_focus(), 'the only other window that wants an icon');
}

async function opensAnotherWindow({ input, icon }) {
  const calls = countCalls(icon.app, 'open_new_window');
  const control = Clutter.KEY_Control_L;
  try {
    await input.click(icon, Clutter.BUTTON_MIDDLE);
    expect(calls.count === 1, 'The middle button does not open a window');
    input.setKey(control, 'PRESSED');
    await input.click(icon);
    input.setKey(control, 'RELEASED');
    expect(calls.count === 2, 'Control does not open a window');
    await input.click(icon);
    expect(calls.count === 2, 'A click opens a window although there is one');
  } finally {
    calls.restore();
  }
}

async function startsApplications({ input, dock }) {
  const icon = getAppIcon(dock, FAVORITE);
  const calls = countCalls(icon.app, 'activate');
  try {
    await input.click(icon);
    expect(calls.count === 1, 'The application does not start');
  } finally {
    calls.restore();
  }
}

async function followsTheWorkspace({ input, dock, icon, windows }) {
  const [window] = windows;
  const waitForIcon = (isListed, reason) =>
    waitForFrame(
      () => Boolean(getAppIcon(dock, APPLICATION)) === isListed,
      `${reason} to ${isListed ? 'add' : 'remove'} the icon`,
    );
  expect(icon._dot.visible, 'The application has no dot');
  showWorkspace(1);
  await waitForIcon(false, 'another workspace');
  window.change_workspace_by_index(1, false);
  await waitForIcon(true, 'the window');
  showWorkspace(0);
  await waitForIcon(false, 'the first workspace');
  window.stick();
  await waitForIcon(true, 'a window on all workspaces');
  window.unstick();
  window.change_workspace_by_index(0, false);

  window.hide_from_window_list();
  await waitForIcon(false, 'a window that wants no icon');
  window.show_in_window_list();
  await waitForIcon(true, 'a window that wants its icon again');

  // Favorites stay without a window here, and a click must not lead to another workspace.
  global.settings.set_strv('favorite-apps', [APPLICATION]);
  try {
    window.change_workspace_by_index(1, false);
    const favorite = await waitForFrame(() => {
      const candidate = getAppIcon(dock, APPLICATION);
      return candidate && !candidate._dot.visible && candidate;
    }, 'the favorite without a dot');
    const calls = countCalls(favorite.app, 'open_new_window');
    await waitForIcons(dock);
    await waitForLayout();
    await input.click(favorite);
    calls.restore();
    expect(calls.count === 1 && !window.has_focus(), 'The click opens no window here');
    await input.moveTo(AWAY);
  } finally {
    global.settings.set_strv('favorite-apps', [FAVORITE]);
  }
}

function getRectangle({ x, y, width, height }) {
  return new Mtk.Rectangle({ x, y, width, height });
}

function getCenter(actor) {
  const { x, y } = actor.get_transformed_extents().get_center();
  return [x, y];
}

async function raisesTheWindowUnderADrag({ dock, icon, windows }) {
  const [window] = windows;
  const other = await openWindow();
  await waitForFrame(() => other.has_focus(), 'the other application');
  const item = icon.get_parent();
  const drag = dragFromApplication();
  try {
    drag.moveTo(getCenter(icon));
    expect(item.has_style_class_name('aurora-drag-hover'), 'The icon does not stand out');
    await waitForTiming(200, 'delay before the window, which has not ended yet');
    drag.moveTo(getCenter(dock.dash._showAppsIcon));
    expect(!item.has_style_class_name('aurora-drag-hover'), 'The icon keeps its look');
    await waitForTiming(600, 'negative check: longer than the delay');
    expect(other.has_focus(), 'It raises a window for a drag that goes past');
    drag.moveTo(getCenter(icon));
    await waitForFrame(() => window.has_focus(), 'the window under the drag');
  } finally {
    drag.end();
  }
  expect(!item.has_style_class_name('aurora-drag-hover'), 'The icon keeps its look at the end');
}

/** They only look for a place on the dock. */
async function ignoresOtherIcons({ input, dock, icon }) {
  const other = await openWindow();
  await waitForFrame(() => other.has_focus(), 'the other application');
  await waitForIcons(dock);
  await input.pickUp(getAppIcon(dock, FAVORITE));
  try {
    await input.moveTo(AWAY);
    await input.moveTo(getCenter(icon));
    await waitForTiming(600, 'negative check: longer than the delay before the window');
    expect(other.has_focus(), 'An icon that is moved raises the window of another one');
    await input.moveTo(AWAY);
  } finally {
    input.setButton('RELEASED');
  }
}

const isMenu = (window) => MENU_TYPES.includes(window.get_window_type());

/** Runs a check while an application has a menu open, and something else as it opens. */
async function withMenu(check, { height = TALL, onOpen = () => {} } = {}) {
  const script = Gio.File.new_for_uri(import.meta.url).resolve_relative_path(
    '../fixtures/waylandPopup.js',
  );
  const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.STDIN_PIPE });
  launcher.setenv('GDK_BACKEND', 'wayland', true);
  const process = launcher.spawnv(['gjs', '-m', script.get_path()]);
  const heights = new Gio.DataOutputStream({ base_stream: process.get_stdin_pipe() });
  const setHeight = (value) => heights.put_string(`${value}\n`, null);
  const id = global.display.connect('window-created', (_display, window) => {
    if (isMenu(window)) onOpen();
  });
  try {
    setHeight(height);
    const menu = await waitForFrame(
      () => global.get_window_actors().find((actor) => actor.mapped && isMenu(actor.meta_window)),
      'the menu',
    );
    await check(menu, setHeight);
  } finally {
    global.display.disconnect(id);
    process.force_exit();
  }
}

/** The menus of applications are windows, so they would open below the dock. */
async function staysBelowTheirMenus() {
  const { container } = await createDock({ 'dock-intellihide': true });
  expect(container.get_parent() === Main.uiGroup, 'It starts among the windows');
  await withMenu(async (menu) => {
    const owner = menu.meta_window.get_transient_for().get_compositor_private();
    await waitForFrame(() => {
      const actors = global.window_group.get_children();
      const [below, middle, above] = [owner, container, menu].map((actor) => actors.indexOf(actor));
      return below !== -1 && below < middle && middle < above;
    }, 'the dock to go between the window and its menu');
  });
  await waitForFrame(() => container.get_parent() === Main.uiGroup, 'the dock to come back');
  const actors = Main.uiGroup.get_children();
  expect(
    actors.indexOf(container) < actors.indexOf(global.top_window_group),
    'It comes back above the menus of the Shell',
  );
}

/** The dock loses its blur below a menu, which would show all over the screen. */
async function staysAboveTheWindowsUntilAMenuReachesIt() {
  const { container } = await createDock({ 'dock-intellihide': true });
  let moves = 0;
  container.connect('parent-set', () => moves++);
  await withMenu(
    async (menu, setHeight) => {
      const reachesIt = () => menu.meta_window.get_frame_rect().overlap(getRectangle(container));
      await waitForTiming(300, 'negative check: longer than a menu takes to open');
      expect(!reachesIt() && moves === 0, 'The dock moves for a menu that is somewhere else');
      setHeight(TALL);
      await waitForFrame(reachesIt, 'the menu to grow');
      expect(container.get_next_sibling() === menu, 'The dock covers a menu that grew');
      setHeight(20);
      await waitForFrame(() => container.get_parent() === Main.uiGroup, 'the dock to come back');
    },
    { height: 20 },
  );
}

async function goesBelowAMenuThatItReaches() {
  const { container } = await createDock({ 'dock-intellihide': true, 'dock-icon-size': 16 });
  await withMenu(async (menu) => {
    const reachesIt = () => menu.meta_window.get_frame_rect().overlap(getRectangle(container));
    await waitForTiming(300, 'negative check: longer than a menu takes to open');
    expect(!reachesIt(), 'The menu reaches a small dock');
    changeSettings({ 'dock-icon-size': 64 });
    await waitForFrame(reachesIt, 'the dock to grow');
    await waitForFrame(() => container.get_next_sibling() === menu, 'the dock below the menu');
  });
}

/** The overview hides the windows, and with them a dock that is below a menu. */
async function comesBackForTheOverview() {
  const dock = await createDock({ 'dock-intellihide': true });
  await withMenu(async () => {
    await waitForFrame(() => dock.container.get_parent() === global.window_group, 'the dock');
    Main.overview.show();
    await waitForFrame(() => !Main.overview.animationInProgress, 'the overview');
    expect(isShown(dock), 'The dock does not enter the overview');
  });
}

/** Going below the menu stops the animations of the dock, which would stay halfway. */
async function goesOnWithItsAnimations() {
  const dock = await createDock();
  const { container, visibility } = dock;
  for (const [name, waitForEnd] of [
    ['show', waitUntilShown],
    ['hide', waitUntilHidden],
  ])
    await withMenu(
      async () => {
        await waitForFrame(() => container.get_parent() === global.window_group, 'the dock');
        await waitForEnd(dock, `the animation to ${name}`);
      },
      { onOpen: () => visibility[name]() },
    );

  visibility.show();
  await waitUntilShown(dock, 'the request');
  const item = getAppIcon(dock).get_parent();
  let isGone = false;
  item.connect('destroy', () => (isGone = true));
  await withMenu(() => waitForFrame(() => isGone, 'an icon to go away'), {
    onOpen: () => item.animateOutAndDestroy(),
  });
}

export function run() {
  return runDockScenarios([
    withWindows(1, addsApplicationsAtTheEnd),
    withWindows(3, goesThroughTheWindows),
    withWindows(1, opensAnotherWindow),
    withWindows(1, startsApplications),
    withWindows(1, followsTheWorkspace, { 'dock-intellihide': true }),
    withWindows(1, raisesTheWindowUnderADrag),
    withWindows(1, ignoresOtherIcons),
    staysBelowTheirMenus,
    staysAboveTheWindowsUntilAMenuReachesIt,
    goesBelowAMenuThatItReaches,
    comesBackForTheOverview,
    goesOnWithItsAnimations,
  ]);
}
