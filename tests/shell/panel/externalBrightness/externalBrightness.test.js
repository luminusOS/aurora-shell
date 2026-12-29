import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { QuickSlider } from 'resource:///org/gnome/shell/ui/quickSettings.js';
import { Slider } from 'resource:///org/gnome/shell/ui/slider.js';

import { runGtkScript } from '../../support/gtkProcess.js';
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

const BUS_NAME = 'com.ddcutil.DdcutilService';
const INTERFACE_NAME = 'com.ddcutil.DdcutilInterface';
const BRIGHTNESS = 0x10;
const MODULE_KEY = 'module-external-brightness';
const CALIBRATIONS_KEY = 'external-brightness-calibrations';
const TARGETS_INTERFACE = 'org.gnome.Shell.Extensions.AuroraShell.Brightness';
const TARGETS_PATH = `/${TARGETS_INTERFACE.replaceAll('.', '/')}`;

const DETECTION_ARGS = `
      <arg name="flags" type="u" direction="in"/>
      <arg name="number_of_displays" type="i" direction="out"/>
      <arg name="detected_displays" type="a(iiisssqsu)" direction="out"/>
      <arg name="error_status" type="i" direction="out"/>
      <arg name="error_message" type="s" direction="out"/>`;

const SERVICE_INFO = Gio.DBusInterfaceInfo.new_for_xml(`
<node>
  <interface name="${INTERFACE_NAME}">
    <method name="Detect">${DETECTION_ARGS}
    </method>
    <method name="ListDetected">${DETECTION_ARGS}
    </method>
    <method name="GetVcp">
      <arg name="display_number" type="i" direction="in"/>
      <arg name="edid_txt" type="s" direction="in"/>
      <arg name="vcp_code" type="y" direction="in"/>
      <arg name="flags" type="u" direction="in"/>
      <arg name="vcp_current_value" type="q" direction="out"/>
      <arg name="vcp_max_value" type="q" direction="out"/>
      <arg name="vcp_formatted_value" type="s" direction="out"/>
      <arg name="error_status" type="i" direction="out"/>
      <arg name="error_message" type="s" direction="out"/>
    </method>
    <method name="SetVcpWithContext">
      <arg name="display_number" type="i" direction="in"/>
      <arg name="edid_txt" type="s" direction="in"/>
      <arg name="vcp_code" type="y" direction="in"/>
      <arg name="vcp_new_value" type="q" direction="in"/>
      <arg name="client_context" type="s" direction="in"/>
      <arg name="flags" type="u" direction="in"/>
      <arg name="error_status" type="i" direction="out"/>
      <arg name="error_message" type="s" direction="out"/>
    </method>
    <signal name="VcpValueChanged">
      <arg name="display_number" type="i"/>
      <arg name="edid_txt" type="s"/>
      <arg name="vcp_code" type="y"/>
      <arg name="vcp_new_value" type="q"/>
      <arg name="source_client_name" type="s"/>
      <arg name="source_client_context" type="s"/>
      <arg name="flags" type="u"/>
    </signal>
  </interface>
</node>`);

/** Stands for the scale of a built-in display, which the test machine does not have. */
const NativeScale = GObject.registerClass(
  {
    Properties: {
      value: GObject.ParamSpec.double('value', null, null, GObject.ParamFlags.READWRITE, 0, 1, 0.8),
    },
  },
  class NativeScale extends GObject.Object {
    name = 'Built-in Display';
    monitor = monitorManager.get_logical_monitors()[0];
  },
);

/**
 * Stands for ddcutil-service. As with the real one, ListDetected returns the last detection and
 * only Detect finds newly connected displays.
 */
class FakeDdcutilService {
  detected = [];
  calls = [];
  /** Services older than 1.0.14 have no ListDetected. */
  isOld = false;
  /** What gets no answer until `release()`. */
  _held = null;
  _waiting = [];
  _ownerId = 0;
  _exported = Gio.DBusExportedObject.wrapJSObject(SERVICE_INFO, this);

  constructor(displays) {
    this.connected = displays;
    this._exported.export(Gio.DBus.session, '/com/ddcutil/DdcutilObject');
  }

  own() {
    return new Promise((resolve) => {
      this._ownerId = Gio.DBus.session.own_name(BUS_NAME, 0, () => resolve(), null);
    });
  }

  unown() {
    if (this._ownerId) Gio.DBus.session.unown_name(this._ownerId);
    this._ownerId = 0;
  }

  destroy() {
    this.unown();
    this._exported.unexport();
  }

  /** Keeps back the answers to `detection`, or to the reading of a display, such as `read 2`. */
  hold(request) {
    this._held = request;
  }

  release() {
    this._held = null;
    for (const answer of this._waiting.splice(0)) answer();
  }

  /** Tells that another client changed the brightness of a display. */
  announceChange(display, value) {
    display.brightness = value;
    this._exported.emit_signal(
      'VcpValueChanged',
      new GLib.Variant('(isyqssu)', [display.number, display.edid, BRIGHTNESS, value, '', '', 0]),
    );
  }

  DetectAsync(_parameters, invocation) {
    this.calls.push('Detect');
    this.detected = [...this.connected];
    this._answerDetection(invocation);
  }

  ListDetectedAsync(_parameters, invocation) {
    this.calls.push('ListDetected');
    if (this.isOld)
      invocation.return_dbus_error('org.freedesktop.DBus.Error.UnknownMethod', 'No such method');
    else this._answerDetection(invocation);
  }

  GetVcpAsync([number, edid], invocation) {
    const display = this._find(number, edid);
    const request = `read ${display.number}`;
    this.calls.push(request);
    const status = display.isReadable ? 0 : -3005;
    const reply = [display.brightness, display.max, '', status, 'No answer'];
    this._answer(request, invocation, new GLib.Variant('(qqsis)', reply));
  }

  SetVcpWithContext(number, edid, code, value) {
    const display = this._find(number, edid);
    display.brightness = value;
    this.calls.push(
      `write ${value} to ${display.model}${code === BRIGHTNESS ? '' : ` as ${code}`}`,
    );
    return [0, ''];
  }

  _find(number, edid) {
    return this.connected.find((display) =>
      edid ? display.edid === edid : display.number === number,
    );
  }

  _answerDetection(invocation) {
    const displays = this.detected.map(({ number, vendor, model, serial, edid }) => [
      number,
      0,
      0,
      vendor,
      model,
      serial,
      0,
      edid,
      0,
    ]);
    const reply = new GLib.Variant('(ia(iiisssqsu)is)', [displays.length, displays, 0, '']);
    this._answer('detection', invocation, reply);
  }

  _answer(request, invocation, reply) {
    const answer = () => invocation.return_value(reply);
    if (request === this._held) this._waiting.push(answer);
    else answer();
  }
}

const createDisplay = (number, model, changes = {}) => ({
  number,
  model,
  vendor: 'TST',
  serial: `S${number}`,
  edid: `EDID-${number}`,
  brightness: 10,
  max: 50,
  isReadable: true,
  ...changes,
});

const { menu: quickSettings } = Main.panel.statusArea.quickSettings;
const monitorManager = global.backend.get_monitor_manager();
const settings = getAuroraSettings();
let nativeItem = null;
let nativeScale = null;
let service = null;
/** The display that Mutter knows as the monitor of the test, and one that it does not know. */
let matching = null;
let other = null;
let osds = [];
let startingCalls = [];
/** How many times the preferences were told to look again. */
let announcements = 0;

const walk = (actor) => [actor, ...actor.get_children().flatMap(walk)];
const getMaster = () =>
  quickSettings._grid
    .get_children()
    .find((item) => item.style_class?.includes('aurora-external-brightness-master'));
const getRows = () =>
  getMaster()
    .menu._getMenuItems()
    .map((item) => ({
      label: walk(item).find((actor) => actor instanceof St.Label),
      slider: walk(item).find((actor) => actor instanceof Slider),
    }));
const getNames = () => getRows().map(({ label }) => label.text);
const getSlider = (name) => getRows().find(({ label }) => label.text === name).slider;

/** Checks the levels of the master, the built-in display and the external ones. */
function expectLevels(expected, situation) {
  const levels = [getMaster(), ...getRows()].map(({ slider }) => slider.value);
  expect(
    levels.length === expected.length &&
      levels.every((level, index) => Math.abs(level - expected[index]) < 0.001),
    `${situation}, the levels are ${levels.map((level) => level.toFixed(3))}`,
  );
}

function expectNames(expected, situation) {
  const names = getNames();
  expect(names.join() === expected.join(), `${situation}, the menu shows ${names.join()}`);
}

/** Checks what the service has got since the last check, without the reading of each display. */
function expectCalls(expected, situation) {
  const calls = service.calls.splice(0).filter((call) => !call.startsWith('read'));
  expect(calls.join() === expected.join(), `${situation}, the service gets ${calls.join()}`);
}

async function getTargets() {
  const reply = await Gio.DBus.session.call(
    'org.gnome.Shell',
    TARGETS_PATH,
    TARGETS_INTERFACE,
    'GetTargets',
    null,
    null,
    Gio.DBusCallFlags.NO_AUTO_START,
    1000,
    null,
  );
  const [targets] = reply.deepUnpack();
  return targets.map(([id, name, ...calibration]) => ({
    id,
    name,
    calibration: calibration.slice(0, 4).join(),
    isAvailable: calibration[4],
  }));
}

/** The bus keeps the order, so this ends after everything that was sent before it has arrived. */
const waitForTheBus = getTargets;

/** Waits until the module has found the displays and read each one of them. */
async function waitForRefresh() {
  await waitForFrame(
    () => service.connected.every(({ number }) => service.calls.includes(`read ${number}`)),
    'every display to be read',
  );
  const targets = await getTargets();
  expect(
    targets.every(({ isAvailable }) => isAvailable),
    `After a refresh, the targets are ${JSON.stringify(targets)}`,
  );
}

async function refresh() {
  service.calls = [];
  Main.layoutManager.emit('monitors-changed');
  await waitForRefresh();
}

async function setEnabled(enabled) {
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'external-brightness', enabled);
}

/** Runs `action` while Mutter also reports another monitor. */
async function withMonitor(properties, action) {
  const { get_monitors: getMonitors } = monitorManager;
  const extra = {
    get_vendor: () => 'TST',
    get_product: () => properties.product,
    get_serial: () => properties.serial,
    get_display_name: () => properties.product,
    get_connector: () => 'DP-99',
    get_backlight: () => properties.backlight || null,
    is_active: () => properties.isActive,
  };
  monitorManager.get_monitors = () => [...getMonitors.call(monitorManager), extra];
  try {
    await action();
  } finally {
    monitorManager.get_monitors = getMonitors;
  }
}

function setNativeScale(scale) {
  nativeScale = scale;
  Main.brightnessManager.emit('changed');
}

async function calibrate(display, profile) {
  const label = display.name || display.model;
  const { id } = (await getTargets()).find(({ name }) => name === label);
  announcements = 0;
  settings.set_strv(CALIBRATIONS_KEY, [`${id}:${profile}`]);
  await waitForFrame(() => announcements === 2, 'the calibration to be in use');
}

async function listsEveryDisplay() {
  expectNames(['Built-in Display', matching.name, 'TEST-27'], 'At first');
  expectLevels([0.8, 0.8, 0.4, 0.2], 'At first');
  const { accessible_name: accessibleName } = getSlider('TEST-27');
  expect(accessibleName === 'Brightness of TEST-27', `A slider is called "${accessibleName}"`);

  const master = getMaster();
  expect(master.get_next_sibling() === nativeItem, 'It is not in the place of the slider of GNOME');
  expect(master.visible && !nativeItem.visible, 'It does not replace the slider of GNOME');
  master._menuButton.emit('clicked', 1);
  expect(master.menu.isOpen, 'The arrow does not open the menu');
}

async function movesEveryDisplayAtOnce() {
  const { slider } = getMaster();
  slider.value = 0.7;
  expectLevels([0.7, 0.7, 0.3, 0.1], 'After a small step');
  expect(osds.length === 1, `One change shows the OSD ${osds.length} times`);
  await waitForTiming(250, 'delay: the pause between two writes');
  slider.value = 0;
  expectLevels([0, 0, 0, 0], 'At the start');
  await waitForTiming(250, 'delay: the pause between two writes');
  slider.value = 1;
  expectLevels([1, 1, 1, 1], 'At the end');
  await waitForTheBus();
  const expected = [30, 5, 0, 0, 100, 50].map(
    (value, index) => `write ${value} to ${[matching, other][index % 2].model}`,
  );
  expectCalls(expected, 'After three changes');
}

async function movesOneDisplay() {
  getSlider(matching.name).value = 0.9;
  expectLevels([0.9, 0.8, 0.9, 0.2], 'After a change to an external display');
  expect(osds.splice(0).join() === '0: 0.90', 'The OSD does not show the display that changed');
  getSlider('TEST-27').value = 0.5;
  expect(osds.length === 0, 'There is an OSD for a display that Mutter does not know');
  getSlider('Built-in Display').value = 0.1;
  expect(Math.abs(nativeScale.value - 0.1) < 0.001, 'The built-in display does not change');
  expectLevels([0.9, 0.1, 0.9, 0.5], 'After a change to each display');
  await waitForTheBus();
  expectCalls([`write 90 to ${matching.model}`, 'write 25 to TEST-27'], 'After each change');
}

async function waitsForTheEndOfADrag() {
  const slider = getSlider('TEST-27');
  slider.emit('drag-begin');
  service.announceChange(other, 45);
  await waitForTheBus();
  expect(Math.abs(slider.value - 0.2) < 0.001, 'A change by another client moves it during a drag');
  slider.emit('drag-end');
  expectLevels([0.9, 0.8, 0.4, 0.9], 'After the drag');

  slider.emit('drag-begin');
  service.announceChange(other, 5);
  await waitForTheBus();
  slider.value = 0.6;
  slider.emit('drag-end');
  expectLevels([0.8, 0.8, 0.4, 0.6], 'After a drag that is newer than the other change');
  await waitForTheBus();
  expectCalls(['write 30 to TEST-27'], 'After both drags');
}

/** Displays refuse some steps of a drag, or change on their own meanwhile. */
async function endsWhereTheDragEnds() {
  service.announceChange(matching, 90);
  service.announceChange(other, 25);
  await waitForTheBus();
  expectLevels([0.9, 0.8, 0.9, 0.5], 'Before the drag');

  const { slider } = getMaster();
  slider.emit('drag-begin');
  slider.value = 0.8;
  service.calls = [];
  service.hold('detection');
  Main.layoutManager.emit('monitors-changed');
  await waitForFrame(() => service.calls.includes('ListDetected'), 'the detection to start');
  for (const level of [0.75, 0.7]) slider.value = level;
  service.release();
  await waitForRefresh();
  slider.value = 0.6;
  expectLevels([0.6, 0.5, 0.6, 0.2], 'After a drag that spans a detection');

  service.announceChange(matching, 100);
  await waitForTheBus();
  slider.value = 0.5;
  slider.emit('drag-end');
  expectLevels([0.5, 0.4, 0.5, 0.1], 'After a drag that is newer than the other change');

  service.announceChange(other, 50);
  await waitForTheBus();
  slider.value = 0.9;
  expectLevels([0.9, 0.3, 0.4, 0.9], 'With a step after the drag');

  slider.emit('drag-begin');
  slider.value = 1;
  slider.value = 0.8;
  slider.emit('drag-end');
  expectLevels([0.8, 0.8, 0.8, 0.8], 'After a drag that touches the end');
}

/** If only some of the external displays took a change, the difference between them would change. */
async function waitsForEveryDisplay() {
  service.hold('read 2');
  Main.layoutManager.emit('monitors-changed');
  await waitForFrame(() => service.calls.includes('read 2'), 'the last display to be read');
  const { slider } = getMaster();
  slider.emit('drag-begin');
  slider.value = 0.7;
  slider.emit('drag-end');
  expectLevels([0.7, 0.7, 0.4, 0.2], 'After a drag before every display was read');
  slider.value = 0.3;
  expectLevels([0.4, 0.3, 0.4, 0.2], 'After a step below what the external displays have');

  service.release();
  await waitForRefresh();
  slider.value = 0.3;
  expectLevels([0.3, 0.2, 0.3, 0.1], 'After every display was read');
}

async function returnsToTheTruthWhileDetecting() {
  service.hold('detection');
  announcements = 0;
  Main.layoutManager.emit('monitors-changed');
  const targets = await getTargets();
  expect(
    announcements > 0 && targets.every(({ isAvailable }) => !isAvailable),
    'The preferences do not get to know about the detection',
  );
  await waitForFrame(() => service.calls.includes('ListDetected'), 'the detection to start');
  getSlider('TEST-27').value = 0.9;
  expectLevels([0.8, 0.8, 0.4, 0.2], 'After a change during a detection');
  getMaster().slider.value = 0.7;
  getMaster().slider.value = 0.6;
  expectLevels([0.6, 0.6, 0.4, 0.2], 'After two changes to all during a detection');

  // The displays may be others by now, so this answer is worth nothing.
  Main.layoutManager.emit('monitors-changed');
  service.release();
  await waitForTiming(200, 'negative check: nothing goes on with the first detection');
  expect(
    service.calls.every((call) => !call.startsWith('read')),
    'A detection goes on after the monitors changed again',
  );
  await waitForRefresh();
  expectCalls(['ListDetected', 'ListDetected'], 'After both detections');
}

async function detectsNewMonitors() {
  const slider = getSlider('TEST-27');
  await refresh();
  expectCalls(['ListDetected'], 'After a change to the same monitors');

  service.connected.splice(1, 0, createDisplay(4, 'HOTPLUG-24'));
  await withMonitor({ product: 'Unrelated', serial: '', isActive: true }, refresh);
  expectCalls(['Detect'], 'After a new monitor');
  expectNames(['Built-in Display', matching.name, 'TEST-27', 'HOTPLUG-24'], 'After a new monitor');
  expect(getSlider('TEST-27') === slider, 'A display that stayed has a new slider');

  service.connected = [other];
  await refresh();
  expectCalls(['Detect'], 'After monitors went away');
  expectNames(['Built-in Display', 'TEST-27'], 'After monitors went away');
}

async function leavesBacklightsToGnome() {
  const { model: product, serial } = other;
  const properties = { product, serial, backlight: {}, isActive: false };
  await withMonitor(properties, async () => {
    await refresh();
    expectNames(['Built-in Display', matching.name, 'TEST-27'], 'With an inactive backlight');
    properties.isActive = true;
    service.calls = [];
    Main.layoutManager.emit('monitors-changed');
    await waitForFrame(() => getNames().length === 2, 'GNOME to take over the display');
    expectNames(['Built-in Display', matching.name], 'With an active backlight');
  });
}

async function tellsEqualDisplaysApart() {
  const twins = [5, 6].map((number) => createDisplay(number, 'TWIN', { edid: 'EDID-TWIN' }));
  service.connected.push(...twins);
  service.detected = [...service.connected];
  await refresh();
  expectNames(['Built-in Display', matching.name, 'TEST-27', 'TWIN (1)', 'TWIN (2)'], 'With twins');
  getSlider('TWIN (2)').value = 0.8;
  await waitForTheBus();
  const levels = twins.map(({ brightness }) => brightness).join();
  expect(levels === '10,40', `After a change to the second, the twins are at ${levels}`);
}

async function followsTheScalesOfGnome() {
  nativeScale.value = 0.9;
  expectLevels([0.9, 0.9, 0.4, 0.2], 'After GNOME changed the built-in display');
  setNativeScale(null);
  expectLevels([0.4, 0.4, 0.2], 'Without the built-in display');
  setNativeScale(new NativeScale({ value: 0.6 }));
  expectNames(['Built-in Display', matching.name, 'TEST-27'], 'With another built-in display');
  expectLevels([0.6, 0.6, 0.4, 0.2], 'With another built-in display');
  expect(!nativeItem.visible, 'The slider of GNOME is back');
}

async function givesWayWithoutTheService() {
  const master = getMaster();
  master.menu.open({ animate: false });
  service.unown();
  await waitForFrame(() => !master.visible, 'the sliders to go away with the service');
  expect(nativeItem.visible, 'The slider of GNOME does not return');
  expect(!master.menu.isOpen, 'The menu stays open');
  setNativeScale(null);
  expect(!nativeItem.visible, 'GNOME shows a slider without a display');
  setNativeScale(new NativeScale());
  service.calls = [];
  startingCalls = [];
  await waitForTiming(1000, 'negative check: nothing calls a service that is not there');
  expectCalls([], 'After it went away');

  service.isOld = true;
  await service.own();
  await waitForRefresh();
  expectCalls(['ListDetected', 'Detect'], 'With an older service');
  expectNames(['Built-in Display', matching.name, 'TEST-27'], 'With an older service');
  expect(startingCalls.length === 0, `Another call can start the service: ${startingCalls}`);
}

async function staysInTheStoredRange() {
  await calibrate(other, 'manual:5:35:50');
  expectLevels([0.8, 0.8, 0.4, 5 / 30], 'With a stored range');
  expectCalls([], 'With a stored range');
  getMaster().slider.value = 1;
  await waitForTheBus();
  expectCalls([`write 100 to ${matching.model}`, 'write 35 to TEST-27'], 'At the end of the range');

  await calibrate(other, 'manual:6:35:40');
  const slider = getSlider('TEST-27');
  expect(!slider.reactive && !slider.can_focus, 'A range for another maximum is in use');
  getMaster().slider.value = 0.5;
  await waitForTheBus();
  expect(other.brightness === 35, 'Moving every display changes a paused one');
  expectLevels([0.5, 0.5, 0.5, slider.value], 'With a paused display');

  await calibrate(matching, 'paused:0:0:100');
  osds = [];
  getMaster().slider.value = 0.4;
  expectLevels([0.4, 0.2, 0.5, 0.4], 'With the other display paused');
  expect(osds.join() === '0: 0.20', `With a paused display, the OSD shows ${osds.join()}`);
}

async function keepsTheCalibration() {
  await calibrate(other, 'manual:5:35:50');
  await setEnabled(false);
  service.calls = [];
  await setEnabled(true);
  await waitForRefresh();
  const calibrations = (await getTargets()).map(({ calibration }) => calibration);
  expect(
    calibrations.join(' ') === 'reported,100,0,100 manual,50,5,35',
    `After a restart, the calibrations are ${calibrations.join(' ')}`,
  );
  const [stored] = settings.get_strv(CALIBRATIONS_KEY);
  expect(/^[0-9a-f]{64}:/u.test(stored), `The stored calibration tells the monitor: ${stored}`);
}

async function savesFromThePreferences() {
  service.connected.push(createDisplay(4, 'HOTPLUG-24'));
  service.detected = [...service.connected];
  await refresh();
  service.calls = [];

  const { path } = Main.extensionManager.lookup(EXTENSION_UUID);
  const fixture = Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .resolve_relative_path('fixtures/brightnessPreferences.js');
  const page = Gio.File.new_for_path(`${path}/preferences/brightnessCalibration.js`).get_uri();
  const output = await runGtkScript(fixture, [page]);
  expect(output.includes('GTK_CALIBRATION_PASS'), `The preferences failed: ${output}`);

  const calibrations = (await getTargets()).map(({ calibration }) => calibration);
  expect(
    calibrations.join(' ') === 'reported,100,0,100 manual,50,5,35 paused,50,0,50',
    `After the preferences, the calibrations are ${calibrations.join(' ')}`,
  );
  expectCalls([], 'After the preferences');
}

async function leavesNothingBehind(before) {
  const { menu } = getMaster();
  const sliders = walk(menu.actor).filter((actor) => actor instanceof QuickSlider);
  const menus = [menu, ...sliders.map((slider) => slider.menu)];
  let destroyed = 0;
  for (const each of menus) each.connect('destroy', () => destroyed++);

  await setEnabled(false);
  expect(!getMaster(), 'The sliders stay in Quick Settings');
  expect(menus.length === 4 && destroyed === 4, `${destroyed} of ${menus.length} menus go away`);
  const { length } = quickSettings._overlay.get_children();
  expect(length === before, `${length - before} menus stay in Quick Settings`);
  expect(nativeItem.visible, 'The slider of GNOME does not return');
  await getTargets().then(
    () => expect(false, 'The preferences still get displays'),
    () => {},
  );
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  nativeItem = await waitForFrame(
    () => Main.panel.statusArea.quickSettings._brightness?.quickSettingsItems[0],
    'the brightness slider of the Shell',
  );
  const { brightnessManager, osdWindowManager } = Main;
  Object.defineProperties(brightnessManager, {
    scales: { configurable: true, get: () => [nativeScale].filter(Boolean) },
    globalScale: { configurable: true, get: () => nativeScale },
  });
  const { show } = osdWindowManager;
  osdWindowManager.show = function (icon, label, levels) {
    osds.push(Object.entries(levels).map(([index, { level }]) => `${index}: ${level.toFixed(2)}`));
    return show.call(this, icon, label, levels);
  };
  const { call } = Gio.DBusConnection.prototype;
  Gio.DBusConnection.prototype.call = function (...args) {
    const [name, , , method, , , flags] = args;
    if (name === BUS_NAME && !(flags & Gio.DBusCallFlags.NO_AUTO_START)) startingCalls.push(method);
    return call.apply(this, args);
  };

  const subscription = Gio.DBus.session.signal_subscribe(
    'org.gnome.Shell',
    TARGETS_INTERFACE,
    'Changed',
    TARGETS_PATH,
    null,
    Gio.DBusSignalFlags.NONE,
    () => announcements++,
  );

  const [monitor] = monitorManager.get_monitors();
  try {
    await runScenarios(
      [
        listsEveryDisplay,
        movesEveryDisplayAtOnce,
        movesOneDisplay,
        waitsForTheEndOfADrag,
        endsWhereTheDragEnds,
        waitsForEveryDisplay,
        returnsToTheTruthWhileDetecting,
        detectsNewMonitors,
        leavesBacklightsToGnome,
        tellsEqualDisplaysApart,
        followsTheScalesOfGnome,
        givesWayWithoutTheService,
        staysInTheStoredRange,
        keepsTheCalibration,
        savesFromThePreferences,
        leavesNothingBehind,
      ],
      async (scenario) => {
        matching = createDisplay(1, monitor.get_product(), {
          name: monitor.get_display_name(),
          vendor: monitor.get_vendor(),
          serial: monitor.get_serial(),
          brightness: 40,
          max: 100,
        });
        other = createDisplay(2, 'TEST-27');
        const unreadable = createDisplay(3, 'NO-DDC', { isReadable: false });
        service = new FakeDdcutilService([matching, other, unreadable]);
        service.detected = [...service.connected];
        startingCalls = [];
        setNativeScale(new NativeScale());
        const menusBefore = quickSettings._overlay.get_n_children();
        await service.own();
        await setEnabled(true);
        try {
          await waitForRefresh();
          expectCalls(['ListDetected'], 'At first');
          expect(startingCalls.join() === 'ListDetected', `These start it: ${startingCalls}`);
          osds = [];
          await scenario(menusBefore);
        } finally {
          await setEnabled(false);
          service.destroy();
          settings.reset(CALIBRATIONS_KEY);
        }
      },
    );
  } finally {
    Gio.DBus.session.signal_unsubscribe(subscription);
    delete brightnessManager.scales;
    delete brightnessManager.globalScale;
    osdWindowManager.show = show;
    Gio.DBusConnection.prototype.call = call;
  }
}
