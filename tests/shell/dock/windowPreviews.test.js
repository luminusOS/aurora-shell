import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  APPLICATION,
  AWAY,
  createDock,
  FAVORITE,
  getAppIcon,
  isShown,
  runDockScenarios,
  waitForIcons,
  waitUntilHidden,
  waitUntilShown,
} from '../support/dock.js';
import { getReachableCenter } from '../support/input.js';
import { openClientWindow } from '../support/testClient.js';
import {
  expect,
  waitForCondition,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../support/testUtils.js';
import { readFrame } from '../support/viewPixels.js';
import { openWindow, showWorkspace } from '../support/windows.js';

const DWELL_MS = 300;
const OPEN_CLASS = 'aurora-window-preview-open';

let clients = [];

function findAll(actor, className) {
  const found = actor instanceof St.Widget && actor.has_style_class_name(className) ? [actor] : [];
  return found.concat(actor.get_children().flatMap((child) => findAll(child, className)));
}

const findPopup = () =>
  Main.uiGroup.get_children().find((actor) => findAll(actor, 'aurora-window-preview-popup')[0]);
const findCards = () => findAll(findPopup(), 'aurora-window-preview-card');
const findIn = (card, part) => findAll(card, `aurora-window-preview-${part}`)[0];
const getTitles = () => findCards().map((card) => findIn(card, 'title').text);
const findCard = (title) => findCards()[getTitles().indexOf(title)];

async function openClient(title) {
  const client = await openClientWindow({ appId: APPLICATION.replace('.desktop', ''), title });
  clients.push(client);
  return client.window;
}

/** Opens windows of the application, and a dock that shows them. */
async function openWindows(titles, settings = {}) {
  for (const title of titles) await openClient(title);
  const dock = await createDock({
    'dock-always-show': true,
    'dock-window-previews': true,
    ...settings,
  });
  dock.reveal();
  await waitUntilShown(dock, 'the request');
  const icon = await waitForFrame(() => getAppIcon(dock, APPLICATION), 'the application');
  await waitForIcons(dock);
  return { dock, icon };
}

/** Rests the pointer on the icon until the previews are there. */
async function openPreviews(input, icon, count) {
  await input.hover(icon);
  await waitForFrame(
    () => findPopup()?.mapped && findCards().length === count,
    `${count} previews`,
  );
  await waitForTiming(300, 'animation of the previews');
}

const waitForNoPopup = (reason) => waitForFrame(() => !findPopup(), `${reason} to close it`);

function getBox(actor) {
  const extents = actor.get_transformed_extents();
  const [x, y] = [extents.get_x(), extents.get_y()];
  return { left: x, top: y, right: x + extents.get_width(), bottom: y + extents.get_height() };
}

function expectShape(card, window) {
  const { width, height } = window.get_frame_rect();
  const [shownWidth, shownHeight] = findIn(card, 'thumbnail').get_transformed_size();
  expect(
    shownWidth > 0 && Math.abs(shownHeight - (shownWidth * height) / width) <= 1,
    `A window of ${width}×${height} takes ${shownWidth}×${shownHeight}`,
  );
}

async function waitsForThePointerToRest(input) {
  const { icon } = await openWindows(['Window']);
  const center = getReachableCenter(icon);
  const reach = async () => {
    input.pointer.notify_absolute_motion(GLib.get_monotonic_time(), ...center);
    await waitForCondition({
      evaluate: () => icon.hover,
      signals: [[icon, 'notify::hover']],
      description: 'the icon to know the pointer',
    });
  };

  await reach();
  await input.moveTo(AWAY);
  await waitForTiming(DWELL_MS + 100, 'negative check: longer than the dwell');
  expect(!findPopup(), 'The previews open without the pointer');

  const start = GLib.get_monotonic_time();
  await reach();
  await waitForFrame(findPopup, 'the previews');
  const elapsed = (GLib.get_monotonic_time() - start) / 1000;
  expect(elapsed >= DWELL_MS, `The previews open after ${elapsed} ms`);
}

function followsTheEdge(position) {
  const run = async (input) => {
    const { icon } = await openWindows(['First', 'Second'], { 'dock-position': position });
    await openPreviews(input, icon, 2);
    expect(!icon.get_parent().label.mapped, 'The label shows together with the previews');
    expect(icon.get_parent().has_style_class_name(OPEN_CLASS), 'The icon does not stand out');

    const [first, second] = findCards().map(getBox);
    const isSequence =
      position === 'bottom'
        ? first.top === second.top && first.right < second.left
        : first.left === second.left && first.bottom < second.top;
    expect(isSequence, 'The previews do not follow the edge');
    const [popup, dockIcon] = [getBox(findPopup()), getBox(icon.icon)];
    const isBeside = {
      bottom: popup.bottom <= dockIcon.top,
      left: popup.left >= dockIcon.right,
      right: popup.right <= dockIcon.left,
    }[position];
    expect(isBeside, 'The previews cover the icon');

    for (const [index, card] of findCards().entries()) {
      expectShape(card, clients[index].window);
      const [box, thumbnail, close] = [card, findIn(card, 'thumbnail'), findIn(card, 'close')].map(
        getBox,
      );
      expect(close.right - thumbnail.right === 8, 'The button is not at the right');
      expect(thumbnail.top - close.top === 8, 'The button is not at the top');
      expect(close.right <= box.right && close.top >= box.top, 'The button leaves its card');
    }
  };
  return Object.defineProperty(run, 'name', { value: `followsTheEdge ${position}` });
}

async function followsTheWindows(input) {
  const { icon } = await openWindows(['First']);
  await openPreviews(input, icon, 1);
  const thumbnail = findIn(findCard('First'), 'thumbnail');
  expect(thumbnail.layout_manager instanceof Shell.WindowPreviewLayout, 'It is not alive');

  clients[0].setTitle('Renamed');
  await waitForFrame(() => findCard('Renamed'), 'the new title');
  const [{ window }] = clients;
  const { x, y } = window.get_frame_rect();
  window.move_resize_frame(false, x, y, 300, 500);
  await waitForFrame(() => window.get_frame_rect().height === 500, 'the new size');
  await waitForLayout();
  expectShape(findCard('Renamed'), window);

  const second = await openClient('Second');
  await waitForFrame(() => findCard('Second'), 'the new window');
  await waitForLayout();
  expectShape(findCard('Second'), second);
}

async function keepsTheLabelOfOthers(input) {
  const { dock } = await openWindows(['Window']);
  const icon = getAppIcon(dock, FAVORITE);
  await input.hover(icon);
  await waitForFrame(() => icon.get_parent().label.mapped, 'the label');
  await waitForTiming(DWELL_MS, 'negative check: as long as the dwell');
  expect(!findPopup(), 'An application without windows has previews');
}

async function closesWindows(input) {
  const { icon } = await openWindows(['First', 'Second']);
  await openPreviews(input, icon, 2);
  // Mutter takes the actor of a window away before it closes the dialogs that belong to it.
  const [{ window }] = clients;
  window.get_compositor_private = () => null;
  icon.app.emit('windows-changed');
  delete window.get_compositor_private;
  expect(getTitles().join() === 'Second', `It shows ${getTitles()} while a window closes`);
  icon.app.emit('windows-changed');
  await waitForLayout();

  await input.click(findIn(findCard('First'), 'close'));
  await waitForFrame(() => findCards().length === 1, 'the window to go away');
  await waitForLayout();
  expect(getTitles().join() === 'Second', 'Another window closed');
  await input.click(findIn(findCard('Second'), 'close'));
  await waitForNoPopup('the last window');
}

async function activatesWindows(input) {
  const { icon } = await openWindows(['First', 'Second']);
  const [{ window }] = clients;
  expect(!window.has_focus(), 'The first window kept the focus');
  await openPreviews(input, icon, 2);
  await input.click(findIn(findCard('First'), 'activate'));
  await waitForFrame(() => window.has_focus(), 'the window to get the focus');
  await waitForNoPopup('the choice');
}

async function showsWhereTheFocusIs(input) {
  const { icon } = await openWindows(['Window']);
  await openPreviews(input, icon, 1);
  const [card] = findCards();
  const [view] = global.stage.peek_stage_views();
  for (const part of ['activate', 'close']) {
    const button = findIn(card, part);
    const { left, top, bottom } = getBox(button);
    const readEdge = async () => (await readFrame(view)).pixel(left + 1, (top + bottom) / 2);
    const before = await readEdge();
    button.grab_key_focus();
    await waitForTiming(300, 'animation of the style');
    const after = await readEdge();
    expect(before.join() !== after.join(), `The focus does not show on "${part}": ${after}`);
  }
}

async function holdsTheDock(input) {
  const { dock, icon } = await openWindows(['Window'], { 'dock-always-show': false });
  await openPreviews(input, icon, 1);
  await input.hover(findIn(findCard('Window'), 'activate'));
  await waitForTiming(1000, 'negative check: longer than the delays to hide');
  expect(findPopup()?.mapped, 'The previews close under the pointer');
  expect(isShown(dock), 'The dock hides below its previews');
  await input.moveTo(AWAY);
  await waitForNoPopup('the pointer');
  await waitUntilHidden(dock, 'the end of the previews');
}

async function swapsWithoutWaiting(input) {
  const { dock, icon } = await openWindows(['First']);
  const other = await openWindow();
  const otherIcon = await waitForFrame(
    () =>
      dock.dash._box
        .get_children()
        .map(({ child }) => child)
        .find((child) => child?.app?.get_windows().includes(other)),
    'the icon of the other application',
  );
  await waitForIcons(dock);
  await openPreviews(input, icon, 1);
  const start = GLib.get_monotonic_time();
  const isSwapped = () => findPopup() && !findCard('First');
  const swap = waitForFrame(isSwapped, 'the other previews').then(GLib.get_monotonic_time);
  // It also waits for the animations to end, which has nothing to do with the dwell.
  await input.hover(otherIcon);
  const elapsed = ((await swap) - start) / 1000;
  expect(elapsed < DWELL_MS, `The other previews open after ${elapsed} ms`);
}

async function closesWithItsIcon(input) {
  const { dock, icon } = await openWindows(['Window']);
  await openPreviews(input, icon, 1);
  await input.hover(findIn(findCard('Window'), 'activate'));
  showWorkspace(1);
  try {
    await waitForFrame(() => !getAppIcon(dock, APPLICATION), 'the icon to go away');
    await waitForNoPopup('another workspace');
  } finally {
    showWorkspace(0);
  }
}

/** The Shell replaces the icon of a favorite that moves. */
async function closesWhenItsIconMoves(input) {
  const { dock } = await openWindows(['Window']);
  const isReplaced = (icon) => {
    const current = getAppIcon(dock, APPLICATION);
    return current && current !== icon;
  };
  const favorites = [FAVORITE, APPLICATION];
  try {
    for (const isOpen of [true, false]) {
      await input.moveTo(AWAY);
      global.settings.set_strv('favorite-apps', favorites);
      await waitForLayout();
      await waitForIcons(dock);
      const icon = getAppIcon(dock, APPLICATION);
      if (isOpen) await openPreviews(input, icon, 1);
      else await input.hover(icon);
      global.settings.set_strv('favorite-apps', favorites.toReversed());
      await waitForFrame(() => isReplaced(icon), 'another icon');
      await waitForNoPopup('the new place');
      await waitForTiming(DWELL_MS + 100, 'negative check: longer than the dwell');
      expect(!findPopup(), 'The previews open for an icon that is gone');
    }
  } finally {
    global.settings.set_strv('favorite-apps', [FAVORITE]);
  }
}

async function givesWayToTheMenu(input) {
  const { dock, icon } = await openWindows(['Window']);
  await openPreviews(input, icon, 1);
  await input.click(icon, Clutter.BUTTON_SECONDARY);
  await waitForFrame(() => icon._menu?.isOpen, 'the menu of the application');
  expect(!findPopup(), 'The previews and the menu show together');

  const { x, y } = icon.get_transformed_extents().get_center();
  await input.moveTo(AWAY);
  await input.moveTo([x, y]);
  await waitForTiming(DWELL_MS + 100, 'negative check: longer than the dwell');
  expect(icon._menu.isOpen && !findPopup(), 'The previews open over the menu');
  expect(dock.dash.isInUse(), 'The dock may hide below the menu');
  await input.press(Clutter.KEY_Escape);
}

async function closesOnRequest(input) {
  const { icon } = await openWindows(['Window'], { 'dock-show-in-overview': false });
  for (const [reason, close] of [
    ['Escape', () => input.press(Clutter.KEY_Escape)],
    ['a click on the icon', () => input.click(icon)],
    ['the overview', () => Main.overview.show()],
  ]) {
    await input.moveTo(AWAY);
    await openPreviews(input, icon, 1);
    await close();
    await waitForNoPopup(reason);
    expect(!icon.get_parent().has_style_class_name(OPEN_CLASS), `It stands out after ${reason}`);
  }
}

async function wrapsAndScrollsManyWindows(input) {
  const titles = Array.from({ length: 10 }, (_, index) => `Window ${index + 1}`);
  const { icon } = await openWindows(titles);
  await openPreviews(input, icon, titles.length);

  const popup = findPopup();
  const popupBox = getBox(popup);
  const workArea = Main.layoutManager.getWorkAreaForMonitor(0);
  expect(
    popupBox.left >= workArea.x && popupBox.right <= workArea.x + workArea.width,
    `The popup leaves the monitor horizontally: ${popupBox.left}..${popupBox.right}`,
  );

  const countLabel = findIn(popup, 'count');
  expect(countLabel?.text === '10 windows', `The header shows "${countLabel?.text}"`);

  const rows = findAll(popup, 'aurora-window-preview-row');
  expect(rows.length > 1, `Expected multiple rows, found ${rows.length}`);

  const scrollView = findIn(popup, 'scroll');
  const scrollBox = getBox(scrollView);
  for (const card of findAll(rows[0], 'aurora-window-preview-card')) {
    const box = getBox(card);
    expect(
      box.left >= scrollBox.left && box.right <= scrollBox.right,
      `Card ${findIn(card, 'title').text} is clipped horizontally`,
    );
  }

  expect(scrollView.vscrollbar_visible, 'Many windows should enable vertical scrolling');
  const cards = findCards();
  await input.hover(findIn(cards[0], 'activate'));
  const before = scrollView.vadjustment.value;
  for (let step = 0; step < 6; step++) {
    input.pointer.notify_discrete_scroll(
      GLib.get_monotonic_time(),
      Clutter.ScrollDirection.DOWN,
      Clutter.ScrollSource.WHEEL,
    );
  }
  await waitForFrame(
    () => scrollView.vadjustment.value > before,
    'vertical wheel scrolling to reveal more windows',
  );

  const lastCard = cards.at(-1);
  findIn(lastCard, 'activate').grab_key_focus();
  await waitForTiming(300, 'scroll animation to the focused last window');
  const lastBox = getBox(lastCard);
  expect(
    lastBox.top >= scrollBox.top && lastBox.bottom <= scrollBox.bottom + 1,
    'Focusing the last window did not scroll it into view',
  );
}

/** Closes the windows of a scenario, which the Shell does not own. */
const withClients = (scenario) =>
  Object.defineProperty(
    async (input) => {
      try {
        await scenario(input);
      } finally {
        for (const { process } of clients) process.force_exit();
        clients = [];
      }
    },
    'name',
    { value: scenario.name },
  );

export function run() {
  return runDockScenarios(
    [
      waitsForThePointerToRest,
      followsTheEdge('bottom'),
      followsTheEdge('left'),
      followsTheEdge('right'),
      followsTheWindows,
      keepsTheLabelOfOthers,
      closesWindows,
      activatesWindows,
      showsWhereTheFocusIs,
      holdsTheDock,
      swapsWithoutWaiting,
      closesWithItsIcon,
      closesWhenItsIconMoves,
      givesWayToTheMenu,
      closesOnRequest,
      wrapsAndScrollsManyWindows,
    ].map(withClients),
  );
}
