import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { AWAY, createDock, runDockScenarios } from '../support/dock.js';
import { changeSettings, expect, waitForFrame } from '../support/testUtils.js';

const NAUTILUS_EXECUTABLE = '/usr/bin/nautilus';
const TRASHED_FILES = 40;

const appSystem = Shell.AppSystem.get_default();
const volumeMonitor = Gio.VolumeMonitor.get();

/** What the dock asked other applications to open. */
let opened = [];

/** Removable storage that mounts and ejects like the volumes GVfs announces. */
class FakeStorage {
  constructor(name, { canEject, sortKey = null }) {
    this.connected = true;
    this.mounted = false;
    this.mounts = 0;
    /** The error code of the next operations. While they fail, they also ask something. */
    this.failure = null;
    this.uri = `file:///run/media/aurora/${name}`;

    const drive = {
      is_removable: () => true,
      is_media_removable: () => true,
      can_eject: () => canEject,
      connectObject: () => {},
      disconnectObject: () => {},
    };
    const mount = {
      can_unmount: () => true,
      is_shadowed: () => false,
      get_root: () => Gio.File.new_for_uri(this.uri),
      unmount_with_operation: (_flags, _operation, cancellable, callback) =>
        answer(cancellable, callback, () => {
          this.mounted = false;
          volumeMonitor.emit('mount-removed', null);
        }),
      unmount_with_operation_finish: (result) => result.finish(),
    };
    this.volume = {
      get_name: () => name,
      get_sort_key: () => sortKey,
      get_icon: () => Gio.ThemedIcon.new('drive-removable-media'),
      get_drive: () => drive,
      get_mount: () => (this.mounted ? mount : null),
      can_mount: () => !this.mounted,
      can_eject: () => canEject,
      mount: (_flags, operation, cancellable, callback) => {
        if (this.failure !== null) {
          operation.emit('ask-question', 'Continue?', ['Yes']);
          answer(
            cancellable,
            callback,
            () => {},
            new GLib.Error(Gio.io_error_quark(), this.failure, 'No'),
          );
          return;
        }

        answer(cancellable, callback, () => {
          this.mounted = true;
          this.mounts++;
          volumeMonitor.emit('mount-added', null);
        });
      },
      mount_finish: (result) => result.finish(),
      eject_with_operation: (_flags, _operation, cancellable, callback) =>
        answer(cancellable, callback, () => {
          this.mounted = false;
          this.connected = false;
          volumeMonitor.emit('mount-removed', null);
        }),
      eject_with_operation_finish: (result) => result.finish(),
    };
  }
}

/** GVfs announces a change before the call that caused it returns. */
function answer(cancellable, callback, change, failure = null) {
  GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
    change();
    callback(null, {
      finish: () => {
        cancellable.set_error_if_cancelled();
        if (failure) throw failure;
        return true;
      },
    });
    return GLib.SOURCE_REMOVE;
  });
}

/** Shows items that cannot be used in parentheses. */
const getMenu = (icon) =>
  icon._menu
    ._getMenuItems()
    .map((item) => (item.sensitive ? item.label.text : `(${item.label.text})`))
    .join();

const getNames = ({ dash }) =>
  dash._dashContainer
    .get_children()
    .slice(1)
    .map((child) => child._labelText)
    .join();

const choose = (icon, index) => icon._menu._getMenuItems()[index].activate(null);

async function waitForMenu(icon, menu, reason) {
  await waitForFrame(() => getMenu(icon) === menu, `${reason} to change the menu`).catch(
    (error) => {
      throw new Error(`${error.message}: ${getMenu(icon)} instead of ${menu}`);
    },
  );
}

function expectOpened(locations, description) {
  expect(opened.join() === locations.join(), `${description} opens ${opened}`);
  opened = [];
}

async function opensAndEjectsStorage(input) {
  const stick = new FakeStorage('stick', { canEject: true });
  const card = new FakeStorage('card', { canEject: false });
  volumeMonitor.get_volumes = () =>
    [card, stick].filter(({ connected }) => connected).map(({ volume }) => volume);

  const dock = await createDock({
    'dock-always-show': true,
    'dock-show-external-storage': true,
    'dock-show-trash': true,
  });
  expect(getNames(dock) === 'card,stick,Trash,Show Apps', `The dock has ${getNames(dock)}`);
  const [cardIcon, stickIcon] = dock.dash._fixedItems.icons;
  expect(getMenu(stickIcon) === 'Mount and Open,Eject', `The stick has ${getMenu(stickIcon)}`);
  expect(getMenu(cardIcon) === 'Mount and Open,(Unmount)', `The card has ${getMenu(cardIcon)}`);

  await input.hover(stickIcon);
  for (const state of ['PRESSED', 'RELEASED', 'PRESSED', 'RELEASED']) input.setButton(state);
  await waitForMenu(stickIcon, 'Open,Eject', 'a double click');
  expect(stick.mounts === 1, `The stick was mounted ${stick.mounts} times`);
  expectOpened([stick.uri], 'The stick');
  choose(stickIcon, 0);
  await waitForMenu(stickIcon, 'Open,Eject', 'opening it again');
  expect(stick.mounts === 1, 'The stick is mounted again');
  expectOpened([stick.uri], 'The mounted stick');
  choose(cardIcon, 0);
  expect(getMenu(cardIcon) === '(Mount and Open),(Unmount)', 'It starts another operation');
  await waitForMenu(cardIcon, 'Open,Unmount', 'the card');
  expectOpened([card.uri], 'The card');

  choose(cardIcon, 1);
  await waitForMenu(cardIcon, 'Mount and Open,(Unmount)', 'unmounting');
  for (const [mounted, signal, menu] of [
    [true, 'mount-added', 'Open,Unmount'],
    [false, 'mount-removed', 'Mount and Open,(Unmount)'],
  ]) {
    card.mounted = mounted;
    volumeMonitor.emit(signal, null);
    expect(getMenu(cardIcon) === menu, `After ${signal} the card has ${getMenu(cardIcon)}`);
  }

  choose(stickIcon, 1);
  await waitForFrame(() => getNames(dock) === 'card,Trash,Show Apps', 'the stick to go away');
}

/** The system lists the volumes in no order that a user would know. */
async function keepsStorageInOrder() {
  const volumes = [
    new FakeStorage('stick', { canEject: true }),
    new FakeStorage('Card', { canEject: true }),
    new FakeStorage('zip', { canEject: true, sortKey: '01floppy_zip' }),
    new FakeStorage('backup', { canEject: true }),
  ].map(({ volume }) => volume);
  volumeMonitor.get_volumes = () => volumes;
  const dock = await createDock({ 'dock-always-show': true, 'dock-show-external-storage': true });
  const names = getNames(dock);
  expect(names === 'zip,backup,Card,stick,Show Apps', `The dock has ${names}`);
}

/** Dialogs of the Shell tell the user about some failures. */
async function reportsFailures() {
  const stick = new FakeStorage('stick', { canEject: true });
  volumeMonitor.get_volumes = () => [stick.volume];
  const dock = await createDock({ 'dock-always-show': true, 'dock-show-external-storage': true });
  const [icon] = dock.dash._fixedItems.icons;
  const countReports = () =>
    Main.messageTray
      .getSources()
      .flatMap(({ notifications }) => notifications)
      .filter(({ title, body }) => title.includes('stick') && body === 'No').length;

  for (const [failure, reports, description] of [
    [Gio.IOErrorEnum.FAILED_HANDLED, 0, 'The user hears about a failure twice'],
    [Gio.IOErrorEnum.FAILED, 1, 'The user does not hear about a failure'],
  ]) {
    stick.failure = failure;
    choose(icon, 0);
    expect(Main.modalCount === 1, 'The volume cannot ask anything');
    await waitForMenu(icon, 'Mount and Open,Eject', 'the failure');
    expect(Main.modalCount === 0, 'The question outlives its operation');
    expect(countReports() === reports, description);
  }
  expectOpened([], 'A volume that cannot be mounted');
}

async function opensTheTrash(input) {
  const dock = await createDock({ 'dock-always-show': true, 'dock-show-trash': true });
  const [trash] = dock.dash._fixedItems.icons;
  await input.click(trash);
  expectOpened([`'${NAUTILUS_EXECUTABLE}'`, 'trash://'], 'The trash');

  await input.moveTo(AWAY);
  await input.hover(trash);
  await waitForFrame(() => trash.label.visible, 'the label of the trash');
  await input.click(trash, Clutter.BUTTON_SECONDARY);
  await waitForFrame(() => trash.menuIsOpen, 'the menu of the trash');
  expect(dock.dash.isInUse(), 'The dock may hide below the menu');
  await input.press(Clutter.KEY_Escape);
  await waitForFrame(() => !trash.menuIsOpen, 'the menu of the trash to close');
  trash.child.grab_key_focus();
  await input.press(Clutter.KEY_Menu);
  await waitForFrame(() => trash.menuIsOpen, 'the menu of the trash to open from the keyboard');
  await input.press(Clutter.KEY_Escape);
  expectOpened([], 'The menu');
}

async function emptiesTheTrash() {
  const dock = await createDock({ 'dock-always-show': true, 'dock-show-trash': true });
  const [trash] = dock.dash._fixedItems.icons;
  // Emptying deletes for good, so never let it reach the real trash.
  const folder = Gio.File.new_for_path(GLib.Dir.make_tmp('aurora-trash-XXXXXX'));
  const countFiles = () =>
    [...folder.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null)].length;
  folder.query_info_async = (_attributes, _flags, _priority, cancellable, callback) =>
    answer(cancellable, callback, () => {});
  folder.query_info_finish = () => {
    const info = new Gio.FileInfo();
    info.set_attribute_uint32('trash::item-count', countFiles());
    return info;
  };
  trash._trash = folder;
  for (let i = 0; i < TRASHED_FILES; i++)
    folder.get_child(String(i)).create(Gio.FileCreateFlags.NONE, null).close(null);

  trash._monitor.emit('changed', folder, null, Gio.FileMonitorEvent.CHANGED);
  await waitForMenu(trash, 'Open,Empty Trash', 'a full trash');
  expect(trash.icon.icon.gicon.names[0] === 'user-trash-full', 'The icon is of an empty trash');
  choose(trash, 1);
  await waitForFrame(() => countFiles() === 0, 'the files to go away');
  trash._monitor.emit('changed', folder, null, Gio.FileMonitorEvent.CHANGED);
  await waitForMenu(trash, 'Open,(Empty Trash)', 'an empty trash');
  expect(trash.icon.icon.gicon.names[0] === 'user-trash', 'The icon is of a full trash');
  folder.delete(null);
}

async function needsNautilusForTheTrash() {
  appSystem.lookup_app = () => null;
  const dock = await createDock({ 'dock-always-show': true, 'dock-show-trash': true });
  expect(dock.dash._fixedItems.icons.length === 0, 'It shows a trash that it cannot open');
}

/** Replaces what would mount, open or need something that is not here. */
async function withFakes(scenario, input) {
  const launchAsync = Gio.app_info_launch_default_for_uri_async;
  const launchFinish = Gio.app_info_launch_default_for_uri_finish;
  const createAppInfo = Gio.AppInfo.create_from_commandline;
  const lookupApp = appSystem.lookup_app;
  const nautilus = { get_app_info: () => ({ get_executable: () => NAUTILUS_EXECUTABLE }) };
  const before = Main.uiGroup.get_children();
  Gio.app_info_launch_default_for_uri_async = (uri, _context, cancellable, callback) =>
    answer(cancellable, callback, () => opened.push(uri));
  Gio.app_info_launch_default_for_uri_finish = (result) => result.finish();
  Gio.AppInfo.create_from_commandline = (commandline) => ({
    launch_uris: (uris) => opened.push(commandline, ...uris),
  });
  appSystem.lookup_app = (id) =>
    id === 'org.gnome.Nautilus.desktop' ? nautilus : lookupApp.call(appSystem, id);
  try {
    await scenario(input);
    // The menus of the icons are not in the dock.
    changeSettings({ 'module-dock': false });
    const rest = Main.uiGroup.get_children().filter((actor) => !before.includes(actor));
    expect(rest.length === 0, `The dock leaves ${rest.map((actor) => actor.name || actor)}`);
  } finally {
    Gio.app_info_launch_default_for_uri_async = launchAsync;
    Gio.app_info_launch_default_for_uri_finish = launchFinish;
    Gio.AppInfo.create_from_commandline = createAppInfo;
    delete appSystem.lookup_app;
    delete volumeMonitor.get_volumes;
  }
}

export function run() {
  return runDockScenarios(
    [
      opensAndEjectsStorage,
      keepsStorageInOrder,
      reportsFailures,
      opensTheTrash,
      emptiesTheTrash,
      needsNautilusForTheTrash,
    ].map((scenario) =>
      Object.defineProperty((input) => withFakes(scenario, input), 'name', {
        value: scenario.name,
      }),
    ),
  );
}
