import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
  PopupMenuSection,
  PopupSeparatorMenuItem,
} from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {
  EXTENSION_UUID,
  expect,
  getAuroraSettings,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForLayout,
  waitForModuleState,
} from '../support/testUtils.js';

const MODULE_KEY = 'module-aurora-menu';
const ITEMS = ['about', 'home', 'downloads', 'recent-items', 'settings', 'software', 'extensions'];
const KEYS = [
  ...ITEMS.map((name) => `aurora-menu-show-${name}`),
  'aurora-menu-app-store-command',
  'aurora-menu-custom-items',
  'aurora-menu-custom-item-enabled',
  'aurora-menu-custom-item-label',
  'aurora-menu-custom-item-command',
  'aurora-menu-hide-activities',
  'aurora-menu-icon',
];
const RECENT_FILE = GLib.build_filenamev([GLib.get_user_data_dir(), 'recently-used.xbel']);

let settings;
const appSystem = Shell.AppSystem.get_default();
const { launch_default_for_uri: launchUri } = Gio.AppInfo;

const getButton = () => Main.panel.statusArea['aurora-menu'];
const getActivities = () => Main.panel.statusArea.activities.container;

function getItems(menu = getButton().menu) {
  return menu
    ._getMenuItems()
    .flatMap((item) => (item instanceof PopupMenuSection ? getItems(item) : [item]))
    .filter((item) => item.visible);
}

const getLabels = (menu = undefined) =>
  getItems(menu)
    .map((item) => (item instanceof PopupSeparatorMenuItem ? '-' : item.label.text))
    .join();

function openMenu() {
  const { menu } = getButton();
  menu.close({ animate: false });
  menu.open({ animate: false });
  return menu;
}

function activate(label, menu = getButton().menu) {
  getItems(menu)
    .find((item) => item.label.text === label)
    .activate(null);
}

function setVisible(names) {
  for (const name of ITEMS) settings.set_boolean(`aurora-menu-show-${name}`, names.includes(name));
}

async function setEnabled(enabled) {
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'aurora-menu', enabled);
}

/** Runs a custom command that writes what `sh` gets, and returns it. */
async function runCommand(command, item) {
  const file = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'aurora-menu']);
  const script = `sh -c 'printf "%s|%s" "$NAME" "$1" > ${file}.part; mv ${file}.part ${file}' sh`;
  item(command.replace('SCRIPT', script));
  openMenu();
  activate('Command');
  expect(!getButton().menu.isOpen, 'The menu stays open');
  await waitForFrame(() => GLib.file_test(file, GLib.FileTest.EXISTS), 'the command to run');
  const output = Shell.get_file_contents_utf8_sync(file);
  GLib.unlink(file);
  return output;
}

async function showsTheChosenItems() {
  setVisible(ITEMS);
  settings.set_strv('aurora-menu-custom-items', ['Command | true', 'Incomplete | ONLY=value']);
  openMenu();
  const all =
    'About This PC,-,Home Folder,Downloads,Recent Items,-,System Settings,Software,Extensions,-,Command';
  expect(getLabels() === all, `The menu has ${getLabels()}`);

  setVisible(['downloads', 'extensions']);
  settings.set_strv('aurora-menu-custom-items', []);
  openMenu();
  expect(getLabels() === 'Downloads,-,Extensions', `The menu has ${getLabels()}`);
  setVisible(['about', 'software']);
  openMenu();
  expect(getLabels() === 'About This PC,-,Software', `The menu has ${getLabels()}`);

  setVisible([]);
  openMenu();
  expect(!getButton().menu.isOpen, 'A menu without items opens');
}

async function runsCommands() {
  const setCustomItem = (command) =>
    settings.set_strv('aurora-menu-custom-items', [`Command | ${command}`]);
  const home = GLib.get_home_dir();
  let output = await runCommand(`NAME="$HOME/a dir" SCRIPT ' ARG=value'`, setCustomItem);
  expect(output === `${home}/a dir| ARG=value`, `The command gets ${output}`);

  settings.reset('aurora-menu-custom-items');
  output = await runCommand('NAME=old SCRIPT argument', (command) => {
    settings.set_boolean('aurora-menu-custom-item-enabled', true);
    settings.set_string('aurora-menu-custom-item-label', 'Command');
    settings.set_string('aurora-menu-custom-item-command', command);
  });
  expect(output === 'old|argument', `The old command gets ${output}`);

  const file = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'aurora-menu']);
  const script = `sh -c 'printf "%s|%s" "$NAME" "$1" > ${file}.part; mv ${file}.part ${file}' sh`;
  settings.set_string('aurora-menu-app-store-command', `NAME=store ${script} bazaar`);
  openMenu();
  activate('Software');
  await waitForFrame(
    () => GLib.file_test(file, GLib.FileTest.EXISTS),
    'the software command to run',
  );
  const storeOutput = Shell.get_file_contents_utf8_sync(file);
  GLib.unlink(file);
  expect(storeOutput === 'store|bazaar', `The software command gets ${storeOutput}`);

  setCustomItem('aurora-missing-program');
  openMenu();
  activate('Command');
  await waitForFrame(
    () =>
      Main.messageTray
        .getSources()
        .some(({ notifications }) => notifications.some(({ title }) => title === 'Aurora Menu')),
    'the error of a program that does not exist',
  );
}

async function listsRecentItems() {
  setVisible(['recent-items']);
  const opened = [];
  Gio.AppInfo.launch_default_for_uri = (uri) => opened.push(uri);
  const getSubmenu = () => getItems()[0].menu;
  const waitForLabels = (expected) =>
    waitForFrame(() => getLabels(getSubmenu()) === expected, `the recent items ${expected}`);

  GLib.unlink(RECENT_FILE);
  openMenu();
  await waitForLabels('No recent items');

  const bookmarks = new GLib.BookmarkFile();
  const add = (uri, minute, title = null) => {
    bookmarks.set_mime_type(uri, 'text/plain');
    bookmarks.add_application(uri, 'Test', 'test %u');
    if (title) bookmarks.set_title(uri, title);
    bookmarks.set_modified_date_time(uri, GLib.DateTime.new_utc(2026, 1, 1, 0, minute, 0));
  };
  add('file:///tmp/A%20%26%20B.txt', 50);
  add('https://example.com/caf%C3%A9', 59);
  add('https://example.org/', 55, 'A <title> & more');
  for (let minute = 10; minute < 20; minute++) add(`file:///tmp/${minute}`, minute);
  GLib.mkdir_with_parents(GLib.get_user_data_dir(), 0o700);
  bookmarks.to_file(RECENT_FILE);

  openMenu();
  await waitForLabels('https://example.com/café,A <title> & more,A & B.txt,19,18,17,16,15,14,13');
  activate('A & B.txt', getSubmenu());
  expect(opened.join() === 'file:///tmp/A%20%26%20B.txt', `It opens ${opened}`);
  expect(!getButton().menu.isOpen, 'The menu stays open');

  GLib.file_set_contents(RECENT_FILE, 'not a list');
  openMenu();
  await waitForLabels('No recent items');
}

async function opensApplications() {
  setVisible(ITEMS);
  const opened = [];
  Gio.AppInfo.launch_default_for_uri = (uri) => opened.push(uri);
  let installed = [];
  appSystem.lookup_app = (id) =>
    installed.includes(id) ? { activate: () => opened.push(id) } : null;
  const expectToOpen = (label, expected) => {
    openMenu();
    activate(label);
    expect(opened.join() === expected, `${label} opens ${opened}`);
    opened.length = 0;
  };

  installed = ['gnome-about-panel.desktop', 'org.gnome.Settings.desktop'];
  expectToOpen('About This PC', 'gnome-about-panel.desktop');
  expectToOpen('System Settings', 'org.gnome.Settings.desktop');
  expectToOpen('Home Folder', `file://${GLib.get_home_dir()}`);
  const { DIRECTORY_DOWNLOAD } = GLib.UserDirectory;
  const downloads = GLib.get_user_special_dir(DIRECTORY_DOWNLOAD) || GLib.get_home_dir();
  expectToOpen('Downloads', `file://${downloads}`);

  installed = ['com.mattjakeman.ExtensionManager.desktop'];
  expectToOpen('Extensions', 'com.mattjakeman.ExtensionManager.desktop');
  installed.push('org.gnome.Extensions.desktop');
  expectToOpen('Extensions', 'org.gnome.Extensions.desktop');

  installed = ['org.gnome.Software.desktop'];
  expectToOpen('Software', 'org.gnome.Software.desktop');
  installed.push('io.github.kolunmi.Bazaar.desktop');
  expectToOpen('Software', 'io.github.kolunmi.Bazaar.desktop');
}

async function changesThePanel() {
  await waitForLayout();
  const getIconName = () => getButton().get_first_child().gicon.get_file().get_basename();
  expect(getIconName() === 'aurora-shell-menu-symbolic.svg', `The icon is ${getIconName()}`);
  settings.set_string('aurora-menu-icon', 'luminus');
  expect(getIconName() === 'luminus-os-symbolic.svg', `The other icon is ${getIconName()}`);
  expect(Main.panel._leftBox.get_first_child() === getButton().container, 'The menu is not first');

  expect(getActivities().visible, 'Activities is hidden');
  settings.set_boolean('aurora-menu-hide-activities', true);
  expect(!getActivities().visible, 'Activities remains');
  await setEnabled(false);
  expect(getActivities().visible, 'Activities does not return');
  expect(!getButton(), 'The menu stays in the panel');
  await setEnabled(true);
  expect(!getActivities().visible, 'Activities remains after the module returns');
}

/** The top bar holds notifications back while a menu on their side of the screen is open. */
async function letsNotificationsShowAgain() {
  const { messageTray } = Main;
  const { bannerAlignment } = messageTray;
  messageTray.bannerAlignment = Clutter.ActorAlign.START;
  try {
    openMenu();
    expect(messageTray._bannerBlocked, 'The open menu does not hold notifications back');
    await setEnabled(false);
    expect(!messageTray._bannerBlocked, 'Notifications are held back without the menu');
  } finally {
    messageTray.bannerAlignment = bannerAlignment;
    messageTray.bannerBlocked = false;
  }
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  settings = getAuroraSettings();
  await runScenarios(
    [
      showsTheChosenItems,
      runsCommands,
      listsRecentItems,
      opensApplications,
      changesThePanel,
      letsNotificationsShowAgain,
    ],
    async (scenario) => {
      await setEnabled(true);
      try {
        await scenario();
      } finally {
        getButton()?.menu.close({ animate: false });
        for (const key of KEYS) settings.reset(key);
        delete appSystem.lookup_app;
        Gio.AppInfo.launch_default_for_uri = launchUri;
        GLib.unlink(RECENT_FILE);
      }
    },
  );
}
