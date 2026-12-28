import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import { AppMenu } from 'resource:///org/gnome/shell/ui/appMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  AWAY,
  createDock,
  FAVORITE,
  getAppIcon,
  getDock,
  listApplications,
  runDockScenarios,
  waitForIcons,
  waitUntilHidden,
  waitUntilShown,
} from '../support/dock.js';
import {
  changeSettings,
  ensureOverviewHidden,
  expect,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../support/testUtils.js';
import { openWindow } from '../support/windows.js';

const POSITIONS = ['bottom', 'left', 'right'];
const { layoutManager } = Main;
const monitor = layoutManager.primaryMonitor;

const applications = listApplications(20);

function getBox(actor) {
  const extents = actor.get_transformed_extents();
  const [x, y, width, height] = [
    extents.get_x(),
    extents.get_y(),
    extents.get_width(),
    extents.get_height(),
  ];
  return { left: x, top: y, right: x + width, bottom: y + height, width, height };
}

const isClose = (first, second, tolerance = 1) => Math.abs(first - second) <= tolerance;

/** How far something is from the edge of the dock, inwards. */
function getDistance(position, actor) {
  const { left, right, bottom } = getBox(actor);
  return { bottom: monitor.height - bottom, left, right: monitor.width - right }[position];
}

/** How far the side of something that looks inwards is from the edge of the dock. */
function getDepth(position, actor) {
  const { left, right, top } = getBox(actor);
  return { bottom: monitor.height - top, left: right, right: monitor.width - left }[position];
}

const getTexture = ({ icon }) => icon.icon;

/** Runs a scenario with a dock on each edge, which stays on the screen. */
function onEachEdge(scenario, settings = {}) {
  const run = async (input) => {
    for (const position of POSITIONS) {
      const dock = await createDock({ ...settings, 'dock-position': position });
      dock.visibility.show();
      await waitUntilShown(dock, position);
      try {
        await scenario(dock, position, input);
      } catch (error) {
        throw new Error(`${position}: ${error.message}`);
      }
      await input.moveTo(AWAY);
    }
  };
  return Object.defineProperty(run, 'name', { value: scenario.name });
}

function sitsInTheMiddleOfItsEdge({ container, dash }, position) {
  const area = layoutManager.getWorkAreaForMonitor(monitor.index);
  const box = getBox(container);
  const isMiddle =
    position === 'bottom'
      ? isClose(box.left + box.right, 2 * area.x + area.width)
      : isClose(box.top + box.bottom, 2 * area.y + area.height);
  expect(isMiddle, 'It is not in the middle');
  expect(getDistance(position, container) === 0, 'It is away from the edge');

  const pill = getBox(dash._background);
  for (const icon of [getAppIcon({ dash }), dash._showAppsIcon]) {
    const { left, right, top, bottom } = getBox(getTexture(icon));
    expect(
      left >= pill.left && right <= pill.right && top >= pill.top && bottom <= pill.bottom,
      'Its background does not cover its icons',
    );
  }
  const gap = getDistance(position, dash._background);
  expect(gap >= 8, `Its background is at ${gap} px from the edge`);
  const icon = getTexture(dash._showAppsIcon);
  const [outside, inside] = [
    getDistance(position, icon) - gap,
    getDepth(position, dash._background) - getDepth(position, icon),
  ];
  expect(isClose(outside, inside), `Its icons have ${outside} px outside and ${inside} px inside`);
}

async function slidesTowardsItsEdge({ dash, visibility }, position) {
  const isBottom = position === 'bottom';
  const property = isBottom ? 'translation_y' : 'translation_x';
  const direction = position === 'left' ? -1 : 1;
  visibility.hide();
  await waitForFrame(() => dash[property] * direction > 0, 'the dock to move');
  expect(dash[isBottom ? 'translation_x' : 'translation_y'] === 0, 'It moves sideways');
  await waitForFrame(() => !dash.visible, 'the dock to hide');
}

/** Waits until a maximized window ends where the dock starts. */
async function waitUntilItFits(window, { container }, position, description) {
  const measure = () => {
    const { x, y, width, height } = window.get_frame_rect();
    return {
      bottom: monitor.height - y - height,
      left: x,
      right: monitor.width - x - width,
    }[position];
  };
  await waitForFrame(
    () => measure() === getDepth(position, container),
    `the window to end at the dock ${description}`,
  ).catch((error) => {
    throw new Error(`${error.message}: ${measure()}, ${getDepth(position, container)}`);
  });
}

async function reservesItsEdge(dock, position) {
  const window = await openWindow({ maximized: true });
  await waitUntilItFits(window, dock, position, 'at first');
  expect(
    getDistance(position, dock.dash._background) === 0,
    'It floats over the space that it takes',
  );
  changeSettings({ 'dock-icon-size': 32 });
  await waitUntilItFits(window, dock, position, 'with small icons');

  changeSettings({ 'dock-always-show': false });
  await waitForFrame(() => {
    const { width, height } = window.get_frame_rect();
    return width === monitor.width && height === monitor.height - Main.panel.height;
  }, 'the window to cover the desktop');
  window.delete(global.get_current_time());
}

/** The Shell looks for reserved edges while the dock, which was away, has no layout yet. */
async function reservesItsEdgeAgain(dock, position) {
  const window = await openWindow({ maximized: true });
  Main.overview.show();
  await waitUntilHidden(dock, 'the overview');
  await ensureOverviewHidden();
  await waitUntilShown(dock, 'the end of the overview');
  await waitUntilItFits(window, dock, position, 'after the overview');

  window.make_fullscreen();
  await waitUntilHidden(dock, 'a fullscreen window');
  window.unmake_fullscreen();
  await waitUntilShown(dock, 'the end of the fullscreen window');
  window.unmaximize();
  window.maximize();
  await waitUntilItFits(window, dock, position, 'after it was fullscreen');
}

async function marksRunningApplications(dock, position) {
  const { dash } = dock;
  await openWindow();
  await waitForFrame(() => dash._separator?.mapped, 'the separator');
  const running = await waitForFrame(
    () =>
      dash._box
        .get_children()
        .map(({ child }) => child)
        .find((child) => child?._dot?.visible),
    'the dot of the application',
  );
  await waitForIcons(dock);

  const separator = getBox(dash._separator);
  const [thickness, length] =
    position === 'bottom'
      ? [separator.width, separator.height]
      : [separator.height, separator.width];
  expect(
    thickness === 1 && length === dash.iconSize,
    `The separator is ${thickness} px thick and ${length} px long`,
  );

  const { width, height } = getBox(running._dot);
  expect(width > 0 && width === height, `The dot is ${width}×${height}`);
  expect(
    getDepth(position, running._dot) <= getDistance(position, getTexture(running)),
    'The dot covers the icon',
  );
  expect(
    getDistance(position, running._dot) >= getDistance(position, dash._background),
    'The dot leaves the dock',
  );
}

async function showsLabelsInside(dock, position, input) {
  const icon = getAppIcon(dock);
  await input.hover(icon);
  const { label } = icon.get_parent();
  await waitForFrame(() => label.mapped && label.opacity === 255, 'the label');
  expect(label.text === icon.app.get_name(), `The label says ${label.text}`);
  const distance = getDistance(position, label) - getDepth(position, dock.dash._background);
  expect(
    distance === (position === 'bottom' ? 8 : 0),
    `The label is at ${distance} px from the dock`,
  );
  const [box, center] = [getBox(label), getBox(icon)];
  const isAligned =
    position === 'bottom'
      ? isClose(box.left + box.right, center.left + center.right, 2)
      : isClose(box.top + box.bottom, center.top + center.bottom, 2);
  expect(isAligned, 'The label is not beside its icon');
  await input.moveTo(AWAY);
  await waitForFrame(() => !label.mapped, 'the label to go away');
}

async function opensMenusInside(dock, position, input) {
  const icon = getAppIcon(dock);
  await input.click(icon, Clutter.BUTTON_SECONDARY);
  const { actor } = await waitForFrame(() => icon._menu?.isOpen && icon._menu, 'the menu');
  await waitForTiming(400, 'animation of the menu');
  const distance = getDistance(position, actor) - getDepth(position, getTexture(icon));
  expect(distance >= 0, `The menu covers the icon by ${-distance} px`);
  await input.press(Clutter.KEY_Escape);
}

async function takesItsMenusAway(input) {
  const icon = getAppIcon(await createDock({ 'dock-always-show': true }));
  const countMenus = () =>
    Main.uiGroup.get_children().filter(({ _delegate: menu }) => menu instanceof AppMenu).length;
  const before = countMenus();
  await input.click(icon, Clutter.BUTTON_SECONDARY);
  await waitForFrame(() => icon._menu?.isOpen, 'the menu');
  let isOpen = true;
  icon.connect('menu-state-changed', (_icon, state) => (isOpen = state));
  changeSettings({ 'module-dock': false });
  expect(!isOpen, 'The menu of an application closes after its icon is gone');
  expect(countMenus() === before, 'The menu of an application outlives the dock');
  expect(Main.modalCount === 0, 'The menu keeps the input');
}

async function showsMovedIconsAtOnce() {
  const dock = await createDock({ 'dock-always-show': true });
  const [first, second] = applications;
  try {
    global.settings.set_strv('favorite-apps', [first, second]);
    await waitForFrame(() => getAppIcon(dock, second), 'the favorites');
    await waitForIcons(dock);
    const items = dock.dash._box.get_children();
    global.settings.set_strv('favorite-apps', [second, first]);
    const moved = await waitForFrame(
      () => dock.dash._box.get_children().find((item) => !items.includes(item)),
      'the icon at its new place',
    );
    expect(moved.scale_x === 1, 'An icon that only moves grows again');
  } finally {
    global.settings.set_strv('favorite-apps', [FAVORITE]);
  }
}

async function movesFavorites(dock, position, input) {
  const favorites = applications.slice(0, 3);
  const [first, second, third] = favorites;
  global.settings.set_strv('favorite-apps', favorites);
  try {
    await waitForFrame(() => getAppIcon(dock, third), 'the favorites');
    await waitForIcons(dock);
    const { x, y } = getAppIcon(dock, second).get_transformed_extents().get_center();
    const target = getBox(getAppIcon(dock, third));
    await input.pickUp(getAppIcon(dock, first));
    await input.moveTo([x, y]);
    await input.moveTo(position === 'bottom' ? [target.right - 4, y] : [x, target.bottom - 4]);
    await waitForFrame(() => dock.dash._dragPlaceholder?.mapped, 'the place of the icon');
    input.setButton('RELEASED');
    const expected = [second, first, third].join();
    await waitForFrame(
      () => global.settings.get_strv('favorite-apps').join() === expected,
      `the order ${expected}`,
    ).catch((error) => {
      throw new Error(`${error.message}: ${global.settings.get_strv('favorite-apps')}`);
    });
  } finally {
    global.settings.set_strv('favorite-apps', [FAVORITE]);
  }
}

const storage = Array.from({ length: 6 }, () => ({
  get_name: () => 'Storage',
  get_icon: () => Gio.ThemedIcon.new('drive-harddisk'),
  get_mount: () => null,
  can_eject: () => true,
}));

function getIcons({ dash }) {
  return [
    ...dash._box.get_children().flatMap(({ child }) => (child?.icon ? [child.icon] : [])),
    ...dash._fixedItems.icons.map(({ icon }) => icon),
    dash._showAppsIcon.icon,
  ];
}

async function fitsItsIcons(dock, position) {
  const { container, dash } = dock;
  const getLength = () => (position === 'bottom' ? container.width : container.height);
  const area = layoutManager.getWorkAreaForMonitor(monitor.index);
  const room = position === 'bottom' ? area.width : area.height;

  changeSettings({ 'dock-icon-size': 40 });
  await waitForFrame(() => dash.iconSize === 40, 'the smaller icons');
  expect(getDock() === dock, 'Another icon size needs another dock');
  dash._fixedItems._syncStorage(storage.slice(0, 3));
  await waitForLayout();
  await waitForLayout();
  const length = getLength();
  expect(
    getIcons(dock).every(({ iconSize }) => iconSize === 40),
    'Some icons keep their size',
  );

  const favorites = applications.slice(0, position === 'bottom' ? 20 : 9);
  global.settings.set_strv('favorite-apps', favorites);
  try {
    await waitForFrame(() => dash.iconSize < 40, 'the icons to make room');
    await waitForIcons(dock);
    await waitForLayout();
    expect(getIcons(dock).length === favorites.length + 4, 'Some icons are missing');
    expect(
      getIcons(dock).every(({ iconSize }) => iconSize === dash.iconSize),
      'Some icons have another size',
    );
    const getNeed = () => {
      const [, , width, height] = dash.get_preferred_size();
      return position === 'bottom' ? width : height;
    };
    expect(getNeed() <= room, `The icons need ${getNeed()} px of ${room} px`);

    dash._fixedItems._syncStorage(storage);
    await waitForFrame(() => getNeed() <= room, 'the icons to make room for more storage');
    dash._fixedItems._syncStorage(storage.slice(0, 3));
  } finally {
    global.settings.set_strv('favorite-apps', [FAVORITE]);
  }
  await waitForFrame(() => dash.iconSize === 40 && getLength() === length, 'the icons to return');
}

/** Other extensions may reserve space too, at any time. */
async function followsTheWorkArea() {
  const { container, hotArea } = await createDock();
  const bar = new St.Widget({ width: monitor.width, height: 40, y: monitor.height - 40 });
  const waitForBottom = (bottom, reason) =>
    waitForFrame(
      () => container.y + container.height === bottom && hotArea.y === bottom - 1,
      `the dock to follow ${reason}`,
    );
  layoutManager.addTopChrome(bar, { affectsStruts: true });
  try {
    await waitForBottom(bar.y, 'a bar at its edge');
  } finally {
    bar.destroy();
  }
  await waitForBottom(monitor.height, 'the end of the bar');
}

/** Intellihide has to know which windows would cover a dock that is hidden. */
async function keepsItsPlaceWhileHidden() {
  const dock = await createDock();
  const { container, dash } = dock;
  const { width } = container;
  changeSettings({ 'dock-icon-size': 32 });
  await waitForLayout();
  await waitForLayout();
  expect(!dash.mapped && container.width < width, 'It does not follow the size of its icons');
  const hidden = [container.x, container.y, container.width, container.height].join();
  dock.visibility.show();
  await waitUntilShown(dock, 'the request');
  const shown = [container.x, container.y, container.width, container.height].join();
  expect(hidden === shown, `It moves from ${hidden} to ${shown} when it shows`);
}

export function run() {
  return runDockScenarios([
    onEachEdge(sitsInTheMiddleOfItsEdge),
    onEachEdge(slidesTowardsItsEdge),
    onEachEdge(reservesItsEdge, { 'dock-always-show': true }),
    onEachEdge(reservesItsEdgeAgain, { 'dock-always-show': true, 'dock-show-in-overview': false }),
    onEachEdge(marksRunningApplications),
    onEachEdge(showsLabelsInside),
    onEachEdge(showsLabelsInside, { 'dock-always-show': true }),
    onEachEdge(opensMenusInside),
    takesItsMenusAway,
    showsMovedIconsAtOnce,
    onEachEdge(movesFavorites, { 'dock-always-show': true }),
    onEachEdge(fitsItsIcons),
    followsTheWorkArea,
    keepsItsPlaceWhileHidden,
  ]);
}
