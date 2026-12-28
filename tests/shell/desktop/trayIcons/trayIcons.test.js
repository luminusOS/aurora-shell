import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { expect, EXTENSION_UUID, waitForCondition, waitForFrame } from '../../support/testUtils.js';
import {
  addApplication,
  getTray,
  runTrayScenarios,
  setTrayEnabled,
  waitForEmptyTray,
} from '../../support/tray.js';
import { BackgroundMonitor, TrayClient } from '../../support/trayClient.js';

/** It comes with the Shell, so it is always installed. */
const APP_ID = 'org.gnome.Shell.Extensions';
const HIDE_KEY = 'tray-icons-hide-bg-quick-settings';

const byId = (first, second) => first.localeCompare(second);

function waitForIcons(...ids) {
  const { _icons: icons, _row: row } = getTray();
  const expected = ids.sort(byId).join();
  return waitForCondition({
    evaluate: () => [...icons.keys()].sort(byId).join() === expected,
    signals: [
      [row, 'child-added'],
      [row, 'child-removed'],
    ],
    description: `the icons to be ${expected}`,
  });
}

/** Opens the menu of an icon, and returns its items when the application answers. */
async function openMenu(input, icon) {
  await input.click(icon, Clutter.BUTTON_SECONDARY);
  await waitForFrame(() => icon._menu && icon._menu.isOpen, 'the menu to open');
  return icon._menu._getMenuItems();
}

function expectCalls(calls, expected) {
  expect(calls.join() === expected.join(), `The application got ${calls} instead of ${expected}`);
}

async function iconsLeaveWithTheirApplications() {
  const brief = new TrayClient({ IconName: 'face-smile-symbolic' });
  await brief.register();
  brief.exit();

  const { client: qt } = await addApplication();
  const { client: appIndicator } = await addApplication({}, '/StatusNotifierItem');
  await waitForIcons(...[qt, appIndicator].map(({ busName }) => `${busName}/StatusNotifierItem`));
  qt.exit();
  await waitForIcons(`${appIndicator.busName}/StatusNotifierItem`);
  appIndicator.exit();
  await waitForEmptyTray();
}

async function iconMayBeAFile() {
  const { path } = Main.extensionManager.lookup(EXTENSION_UUID);
  const file = `${path}/icons/hicolor/scalable/status/aurora-shell-menu-symbolic.svg`;
  const { icon } = await addApplication({ IconName: file });
  const { gicon } = icon.image;
  expect(gicon instanceof Gio.FileIcon && gicon.file.get_path() === file, `The icon is ${gicon}`);
}

async function tooltipMayBeWrong() {
  const texts = [
    [['', [], 'Title', 'Description'], 'Description'],
    [['', [], 'Title', ''], 'Title'],
    ['Not what the specification asks for', ''],
  ];
  for (const [ToolTip, expected] of texts) {
    const { icon } = await addApplication({ ToolTip });
    const text = icon.accessible_name || '';
    expect(text === expected, `The tooltip of ${ToolTip} is "${text}"`);
    expect(icon.image.gicon, `The tooltip ${ToolTip} hides the icon`);
  }
}

async function clicksReachTheApplication(input) {
  const { client, icon } = await addApplication();
  const buttons = [Clutter.BUTTON_PRIMARY, Clutter.BUTTON_MIDDLE, Clutter.BUTTON_SECONDARY];
  for (const button of buttons) await input.click(icon, button);
  const { x, y } = icon.get_transformed_extents().get_center();
  const methods = ['Activate', 'SecondaryActivate', 'ContextMenu'];
  expectCalls(
    await client.waitForCalls(3),
    methods.map((method) => `${method} ${Math.round(x)},${Math.round(y)}`),
  );
}

async function menuShowsWhatTheApplicationSays(input) {
  const menu = [
    { id: 1, label: '_Open' },
    { id: 2, label: 'Hidden', visible: false },
    { id: 3, type: 'separator' },
    { id: 4, label: 'More', children: [{ id: 5, label: 'Nested', enabled: false }] },
    // Not what the specification asks for.
    { id: 6, label: 7 },
  ];
  const { client, icon } = await addApplication({ menu });
  const items = await openMenu(input, icon);
  expect(
    items.map((item) => item.label.text).join() === 'Open,,More,7',
    `The menu has ${items.map((item) => item.label.text)}`,
  );
  const [nested] = items[2].menu._getMenuItems();
  expect(nested.label.text === 'Nested' && !nested.sensitive, 'The submenu is not right');

  client.calls.length = 0;
  await input.click(items[0]);
  expectCalls(await client.waitForCalls(1), ['Event 1 clicked']);

  client.menu = [{ id: 8, label: 'New' }];
  const [item, ...others] = await openMenu(input, icon);
  expect(item.label.text === 'New' && others.length === 0, 'The menu still has its old entries');
  client.exit();
  await waitForFrame(() => !icon.reactive, 'the icon to leave');
  expect(!icon._menu.isOpen, 'The application left, but its menu is still open');
}

/** Makes this process, and so all the applications of the test, look like a Flatpak. */
function pretendToBeFlatpak(id) {
  const { new_for_path: newForPath } = Gio.File;
  const pid = new Gio.Credentials().get_unix_pid();
  const contents = new globalThis.TextEncoder().encode(`[Application]\nname=${id}\n`);
  Gio.File.new_for_path = (path) =>
    path === `/proc/${pid}/root/.flatpak-info`
      ? { load_contents_async: async () => [contents] }
      : newForPath(path);
  return () => (Gio.File.new_for_path = newForPath);
}

async function flatpakShowsOneIcon(_input, settings) {
  const ownIcon = `bg:${APP_ID}`;
  new BackgroundMonitor().setApps([{ app_id: APP_ID, message: 'Working' }]);
  await waitForIcons(ownIcon);
  const stopPretending = pretendToBeFlatpak(APP_ID);
  try {
    const { client } = await addApplication();
    const icon = `${client.busName}/StatusNotifierItem`;
    await waitForIcons(icon);
    settings.set_boolean('tray-icons-dedup-bg-apps', false);
    await waitForIcons(ownIcon, icon);
    settings.set_boolean('tray-icons-dedup-bg-apps', true);
    await waitForIcons(icon);
    client.exit();
    await waitForIcons(ownIcon);
  } finally {
    stopPretending();
  }
}

async function quickSettingsHidesBackgroundApps(_input, settings) {
  const [toggle] = Main.panel.statusArea.quickSettings._backgroundApps.quickSettingsItems;
  const waitForToggle = (visible, description) =>
    waitForCondition({
      evaluate: () => toggle.visible === visible,
      signals: [[toggle, 'notify::visible']],
      description,
    });

  const monitor = new BackgroundMonitor();
  settings.set_boolean(HIDE_KEY, false);
  monitor.setApps([{ app_id: APP_ID }]);
  await waitForToggle(true, 'the Shell to show its toggle');
  settings.set_boolean(HIDE_KEY, true);
  await waitForToggle(false, 'the option to hide the toggle');
  toggle._syncVisibility();
  expect(!toggle.visible, 'The Shell can show the toggle again');
  await setTrayEnabled(false);
  expect(toggle.visible, 'The toggle is still hidden without the module');
}

function isWatcherRunning() {
  const reply = Gio.DBus.session.call_sync(
    'org.freedesktop.DBus',
    '/org/freedesktop/DBus',
    'org.freedesktop.DBus',
    'NameHasOwner',
    new GLib.Variant('(s)', ['org.kde.StatusNotifierWatcher']),
    null,
    Gio.DBusCallFlags.NONE,
    -1,
    null,
  );
  return reply.deepUnpack()[0];
}

async function nothingIsLeftWithoutTheModule(input) {
  const { icon } = await addApplication({ menu: [{ id: 1, label: 'Entry' }] });
  await openMenu(input, icon);
  const { icon: iconWithoutMenu } = await addApplication();
  iconWithoutMenu.emit('popup-menu');
  await setTrayEnabled(false);
  expect(!getTray(), 'The tray is still in the panel');
  expect(!isWatcherRunning(), 'Applications still find a tray');
  expect(Main.modalCount === 0, 'A menu still has the input');
  const left = Main.uiGroup
    .get_children()
    .filter(({ style_class: styleClass }) => styleClass && styleClass.includes('aurora-tray'));
  expect(left.length === 0, `These actors were left: ${left}`);

  await setTrayEnabled(true);
  await addApplication();
}

export async function run() {
  await runTrayScenarios([
    iconsLeaveWithTheirApplications,
    iconMayBeAFile,
    tooltipMayBeWrong,
    clicksReachTheApplication,
    menuShowsWhatTheApplicationSays,
    flatpakShowsOneIcon,
    quickSettingsHidesBackgroundApps,
    nothingIsLeftWithoutTheModule,
  ]);
}
