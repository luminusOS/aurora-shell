import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  EXTENSION_UUID,
  expect,
  getAuroraSettings,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForModuleState,
  waitForTiming,
} from '../../support/testUtils.js';

const MODULE_KEY = 'module-bluetooth-menu';

const { menu: quickSettings } = Main.panel.statusArea.quickSettings;
const settings = getAuroraSettings();

/** Has what the Shell uses of a `GnomeBluetooth.Device`. */
const FakeDevice = GObject.registerClass(
  {
    Properties: {
      alias: GObject.ParamSpec.string('alias', null, null, GObject.ParamFlags.READWRITE, 'Phone'),
      icon: GObject.ParamSpec.string('icon', null, null, GObject.ParamFlags.READWRITE, 'phone'),
      connectable: GObject.ParamSpec.boolean(
        'connectable',
        null,
        null,
        GObject.ParamFlags.READWRITE,
        true,
      ),
      connected: GObject.ParamSpec.boolean(
        'connected',
        null,
        null,
        GObject.ParamFlags.READWRITE,
        false,
      ),
      'battery-percentage': GObject.ParamSpec.double(
        'battery-percentage',
        null,
        null,
        GObject.ParamFlags.READWRITE,
        0,
        100,
        0,
      ),
    },
  },
  class FakeDevice extends GObject.Object {
    get_object_path() {
      return '/device';
    }
  },
);

let toggle = null;
let devices = [];
/** Ends each change of a connection that a click has started. */
let changes = [];

const getItem = () => toggle._deviceItems.get('/device');
const getIcon = () => getItem().get_last_child();
const getBattery = () => getIcon().get_previous_sibling();
const getIconName = () =>
  getIcon()
    .gicon.get_file()
    .get_basename()
    .replace(/bbm-bluetooth-?|-?symbolic.svg/gu, '');

function addDevice(properties = {}) {
  const device = new FakeDevice(properties);
  devices = [device];
  toggle._sync();
  return device;
}

function removeDevices() {
  devices = [];
  toggle._removeDevice('/device');
}

async function setEnabled(enabled) {
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'bluetooth-menu', enabled);
}

async function endChange() {
  changes.shift()();
  await waitForFrame(() => !getItem()._spinner.visible, 'the spinner of the Shell to stop');
}

function expectState(icon, isActive, battery, situation) {
  const shown = getBattery().visible ? getBattery().text : null;
  expect(
    getIconName() === icon &&
      getIcon().has_style_class_name('active') === isActive &&
      shown === battery,
    `${situation}, the item shows "${getIconName()}" and ${shown}`,
  );
}

async function showsTheState() {
  const device = addDevice({ battery_percentage: 80 });
  expectState('', false, null, 'While it is disconnected');
  device.connected = true;
  expectState('connected', true, '80%', 'While it is connected');
  device.battery_percentage = 79.6;
  expectState('connected', true, '80%', 'With a fraction');
  device.battery_percentage = 0;
  expectState('connected', true, null, 'Without a known battery');
  for (const child of [getItem()._icon, getItem()._subtitle, getItem()._spinner])
    expect(!child.get_parent(), 'The item still has something that this replaces');
}

async function animatesEveryChange() {
  const device = addDevice();
  getItem().activate(null);
  expectState('connecting-1', true, null, 'After a click');
  await waitForFrame(() => getIconName() === 'connecting-3', 'the animation to go on');
  device.connected = true;
  await waitForFrame(() => getIconName() === 'connecting-1', 'the animation to start again');

  // The Shell stops its spinner a moment before the device tells that it is connected.
  device.connected = false;
  const { _spinner: spinner } = getItem();
  const stopId = spinner.connect('notify::visible', () => {
    device.connected = true;
  });
  const names = [];
  getIcon().connect('notify::gicon', () => names.push(getIconName()));
  await endChange();
  spinner.disconnect(stopId);
  await waitForTiming(300, 'negative check: no other frame of the animation');
  expect(new Set(names).size === 1, `At the end, the icon goes through "${names}"`);
  expectState('connected', true, null, 'At the end');

  getItem().activate(null);
  expectState('disconnecting-1', true, null, 'After another click');
  device.connected = false;
  await endChange();
  await waitForFrame(() => getIconName() === '', 'the icon of a disconnected device');
}

async function keepsTheMenuOpen() {
  addDevice();
  quickSettings.open({ animate: false });
  toggle.menu.open({ animate: false });
  getItem().activate(null);
  expect(toggle.menu.isOpen && quickSettings.isOpen, 'A click on a device closes the menu');
  expect(changes.length === 1, `A click asks for ${changes.length} changes`);
  await endChange();
}

async function givesTheItemsBack() {
  addDevice({ connected: true });
  const item = getItem();
  const shown = item.get_children();
  await setEnabled(false);
  const { _ornamentIcon: ornament, _icon: icon, _label: label, _subtitle: subtitle } = item;
  const expected = [ornament, icon, label, subtitle, item._spinner];
  const children = item.get_children();
  expect(
    children.length === expected.length && children.every((child, i) => child === expected[i]),
    `Without the module, the item has ${children}`,
  );
  expect(!toggle.menu.actor.has_style_class_name('aurora-bt-menu'), 'The menu keeps its style');
  toggle.menu.open({ animate: false });
  item.activate(null);
  expect(!toggle.menu.isOpen, 'A click no longer closes the menu of the Shell');
  await endChange();

  await setEnabled(true);
  expectState('connected', true, null, 'After the module returns');
  expect(item.get_children().length === shown.length, 'The item has something more than before');
}

async function goesAwayWithTheDevice() {
  addDevice();
  const { _spinner: spinner, _icon: icon } = getItem();
  const stateIcon = getIcon();
  getItem().activate(null);
  let destroyed = 0;
  for (const child of [spinner, icon, stateIcon]) child.connect('destroy', () => destroyed++);
  removeDevices();
  expect(destroyed === 3, `${destroyed} of 3 parts go away with the device`);
  await waitForTiming(300, 'negative check: the animation does not go on');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  toggle = await waitForFrame(
    () =>
      quickSettings._grid
        .get_children()
        .find((item) => item instanceof St.Widget && item.constructor.name === 'BluetoothToggle'),
    'the Bluetooth toggle of the Shell',
  );
  const { _client: client } = toggle;
  const { getDevices, toggleDevice } = client;
  client.getDevices = () => devices;
  client.toggleDevice = () => new Promise((resolve) => changes.push(resolve));

  try {
    await runScenarios(
      [
        showsTheState,
        animatesEveryChange,
        keepsTheMenuOpen,
        givesTheItemsBack,
        goesAwayWithTheDevice,
      ],
      async (scenario) => {
        changes = [];
        await setEnabled(true);
        try {
          await scenario();
        } finally {
          quickSettings.close({ animate: false });
          removeDevices();
        }
      },
    );
  } finally {
    Object.assign(client, { getDevices, toggleDevice });
  }
}
