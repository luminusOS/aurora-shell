import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import GWeather from 'gi://GWeather';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { passMinutes, restoreClock, stopClock } from '../../../support/clock.js';
import {
  EXTENSION_UUID,
  expect,
  getAuroraSettings,
  runScenarios,
  waitForExtension,
  waitForModuleState,
} from '../../../support/testUtils.js';

const MODULE_KEY = 'module-weather-clock';
const AFTER_CLOCK_KEY = 'weather-clock-after-clock';

const { _clockDisplay: clock, _weatherItem: weatherItem } = Main.panel.statusArea.dateMenu;
const { _weatherClient: client } = weatherItem;
const { get_default: getNetworkMonitor } = Gio.NetworkMonitor;
const settings = getAuroraSettings();

const Network = GObject.registerClass(
  {
    Properties: {
      connectivity: GObject.ParamSpec.enum(
        'connectivity',
        null,
        null,
        GObject.ParamFlags.READWRITE,
        Gio.NetworkConnectivity,
        Gio.NetworkConnectivity.FULL,
      ),
    },
  },
  class Network extends GObject.Object {},
);

const network = new Network();
let updates = 0;

const hasClass = (name) => (child) => child.has_style_class_name(name);
const getBox = () => clock.get_parent();
const getPill = () => getBox().get_children().find(hasClass('aurora-weather-clock-widget'));
const getPillText = () => {
  const [icon, label] = getPill().get_children();
  return getPill().visible ? `${icon.icon_name} ${label.text}` : null;
};

/** Replaces the weather that the Shell knows, as an update does. */
function setWeather(celsius, { iconName = 'weather-clear-symbolic', ...state } = {}) {
  const info = {
    get_symbolic_icon_name: () => iconName,
    get_value_temp: (unit) => [
      celsius !== null,
      unit === GWeather.TemperatureUnit.DEFAULT ? celsius : 0,
    ],
  };
  for (const [name, value] of Object.entries({ info, available: true, loading: false, ...state }))
    Object.defineProperty(client, name, { configurable: true, value });
  client.emit('changed');
}

async function setEnabled(enabled) {
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'weather-clock', enabled);
}

function expectPill(expected, situation) {
  expect(getPillText() === expected, `${situation}, the clock has "${getPillText()}" beside it`);
}

function expectUpdates(expected, situation) {
  expect(updates === expected, `${situation}, there were ${updates} updates, not ${expected}`);
}

async function showsTheWeather() {
  expectPill(null, 'Before the first update');
  setWeather(23.6);
  expectPill('weather-clear-symbolic 24°', 'After an update');
  setWeather(-3, { iconName: 'weather-snow-symbolic' });
  expectPill('weather-snow-symbolic -3°', 'After another update');
  setWeather(null, { loading: true });
  expectPill('weather-snow-symbolic -3°', 'While it loads');
  setWeather(-3, { available: false });
  expectPill(null, 'Without GNOME Weather');
}

async function followsTheUnit() {
  setWeather(20);
  client.info.get_value_temp = () => [true, 68];
  passMinutes(1);
  expectPill('weather-clear-symbolic 68°', 'A minute after another unit is set');
}

async function keepsItUpToDate() {
  expectUpdates(1, 'At first');
  setWeather(null, { loading: true });
  setWeather(20);
  passMinutes(9);
  expectUpdates(1, 'After nine minutes');
  passMinutes(1);
  expectUpdates(2, 'After ten minutes');
}

async function survivesFailures() {
  setWeather(20);
  passMinutes(10);
  expectUpdates(2, 'After ten minutes');
  for (const [failures, minutes] of [1, 2, 4, 8].entries()) {
    setWeather(null);
    expectPill('weather-clear-symbolic 20°', `After ${failures + 1} failures`);
    passMinutes(minutes - 1);
    expectUpdates(failures + 2, `${minutes - 1} minutes after a failure`);
    passMinutes(1);
    expectUpdates(failures + 3, `${minutes} minutes after a failure`);
  }
  setWeather(null);
  passMinutes(4);
  expectPill('weather-clear-symbolic 20°', 'After 29 minutes');
  passMinutes(1);
  expectPill(null, 'After 30 minutes');

  setWeather(21);
  expectPill('weather-clear-symbolic 21°', 'After an update');
  passMinutes(10);
  setWeather(null);
  passMinutes(1);
  expectUpdates(8, 'A minute after the first failure since then');
}

async function waitsForTheNetwork() {
  setWeather(20);
  network.connectivity = Gio.NetworkConnectivity.LOCAL;
  passMinutes(15);
  expectUpdates(1, 'Without a network');
  expectPill('weather-clear-symbolic 20°', 'Without a network');
  network.connectivity = Gio.NetworkConnectivity.FULL;
  expectUpdates(2, 'As soon as the network is back');
}

async function staysBesideTheClock() {
  settings.set_boolean('module-calendar-reminders', true);
  await waitForModuleState(settings, 'module-calendar-reminders', 'calendar-reminders', true);
  const getOrder = () =>
    getBox()
      .get_children()
      .map((child) => (child === clock ? 'clock' : child.style_class.split(' ').at(-1)))
      .join();
  const [weather, events] = ['aurora-weather-clock-widget', 'aurora-calendar-reminders-widget'];
  expect(getOrder() === `${weather},clock,${events}`, `The order is ${getOrder()}`);

  settings.set_boolean(AFTER_CLOCK_KEY, true);
  const after = `clock,${weather} weather-after-clock,${events}`.replace(`${weather} `, '');
  expect(getOrder() === after, `The order is ${getOrder()}`);
  await setEnabled(false);
  expect(getOrder() === `clock,${events}`, `Without the weather, the order is ${getOrder()}`);
  await setEnabled(true);
  expect(getOrder() === after, `After the weather returns, the order is ${getOrder()}`);

  settings.set_boolean(AFTER_CLOCK_KEY, false);
  expect(getOrder() === `${weather},clock,${events}`, `The order is ${getOrder()}`);
  settings.set_boolean('module-calendar-reminders', false);
  await setEnabled(false);
  expect(clock.has_style_class_name('clock'), 'The clock has lost its pill');
  expect(!getBox().has_style_class_name('aurora-clock-pill-box'), 'The clock is still in a box');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  settings.set_boolean('module-calendar-reminders', false);
  Gio.NetworkMonitor.get_default = () => network;
  client.update = () => updates++;

  await runScenarios(
    [
      showsTheWeather,
      followsTheUnit,
      keepsItUpToDate,
      survivesFailures,
      waitsForTheNetwork,
      staysBesideTheClock,
    ],
    async (scenario) => {
      await setEnabled(false);
      updates = 0;
      stopClock();
      await setEnabled(true);
      try {
        await scenario();
      } finally {
        for (const name of ['info', 'available', 'loading']) delete client[name];
        settings.reset(AFTER_CLOCK_KEY);
        restoreClock();
      }
    },
  );
  Gio.NetworkMonitor.get_default = getNetworkMonitor;
  delete client.update;
}
