import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { QuickSlider } from 'resource:///org/gnome/shell/ui/quickSettings.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import { createInput } from '../../support/input.js';
import {
  ensureOverviewHidden,
  EXTENSION_UUID,
  expect,
  getAuroraSettings,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForLayout,
  waitForModuleState,
} from '../../support/testUtils.js';

const MODULE_KEY = 'module-volume-mixer';
const ALWAYS_SHOW_KEY = 'volume-mixer-always-show';
const AMPLIFY_KEY = 'allow-volume-above-100-percent';
const MAX_LIST_HEIGHT = 300;

const { menu: quickSettings } = Main.panel.statusArea.quickSettings;
const control = Volume.getMixerControl();
const fullVolume = control.get_vol_max_norm();
let streams = [];
let nextId = 1;

/**
 * Stands for a `Gvc.MixerSinkInput`, which cannot exist without a sound server.
 *
 * It keeps what it asks of the server, whose answers only confirm it later.
 */
const FakeStream = GObject.registerClass(
  {
    Properties: {
      volume: GObject.ParamSpec.double(
        'volume',
        null,
        null,
        GObject.ParamFlags.READWRITE,
        0,
        2 * fullVolume,
        fullVolume,
      ),
      'is-muted': GObject.ParamSpec.boolean(
        'is-muted',
        null,
        null,
        GObject.ParamFlags.READWRITE,
        false,
      ),
    },
  },
  class FakeStream extends GObject.Object {
    id = nextId++;
    requests = [];

    get_gicon() {
      return null;
    }

    set_volume(volume) {
      const hasChanged = this.volume !== Math.trunc(volume);
      this.volume = Math.trunc(volume);
      return hasChanged;
    }

    push_volume() {
      this.requests.push((this.volume / fullVolume).toFixed(2));
    }

    change_is_muted(isMuted) {
      this.requests.push(isMuted ? 'mute' : 'unmute');
    }
  },
);

function play(name, description = name, isEvent = false) {
  const stream = new FakeStream();
  Object.assign(stream, { name, description, is_event_stream: isEvent });
  announce(stream);
  return stream;
}

function announce(stream) {
  streams.push(stream);
  control.emit('stream-added', stream.id);
}

function stop(stream) {
  control.emit('stream-removed', stream.id);
  streams = streams.filter((other) => other !== stream);
}

const walk = (actor) => [actor, ...actor.get_children().flatMap(walk)];
const findByClass = (parent, name) =>
  walk(parent).filter((actor) => actor instanceof St.Widget && actor.has_style_class_name(name));

let output = null;
const findOutput = () =>
  quickSettings._grid.get_children().find((item) => item.constructor.name === 'OutputStreamSlider');
const getButton = () =>
  output.child.get_children().find((child) => child.accessible_name === 'Volume Mixer');
const getPanel = () => findByClass(output.menu.actor, 'aurora-volume-mixer')[0];
const getItems = () => findByClass(getPanel(), 'aurora-volume-mixer-item');
const getSlider = (item) => walk(item).find((actor) => actor instanceof QuickSlider);
const getTexts = (parent) =>
  walk(parent)
    .filter((actor) => actor instanceof St.Label && actor.visible)
    .map((label) => label.text);

function expectTexts(expected, situation) {
  const texts = getTexts(getPanel());
  expect(
    texts.length === expected.length && texts.every((text, index) => text === expected[index]),
    `${situation}, the mixer shows ${JSON.stringify(texts)}`,
  );
}

/** Checks what the mixer has asked of the server since the last check. */
function expectRequests(stream, expected, situation) {
  const requests = stream.requests.splice(0).join();
  expect(requests === expected, `${situation}, the server gets "${requests}"`);
}

function expectSlider(level, icon, action, situation) {
  const { slider, iconName, iconLabel } = getSlider(getItems()[0]);
  expect(
    Math.abs(slider.value - level) < 0.001 &&
      iconName === `audio-volume-${icon}-symbolic` &&
      iconLabel === action,
    `${situation}, the slider is at ${slider.value} with ${iconName} and ${iconLabel}`,
  );
}

function expectDevices(situation) {
  const { _deviceSection: devices, menu } = output;
  const { _headerTitle: title, _headerIcon: icon } = menu;
  expect(devices.actor.visible, `${situation}, the menu lacks the devices`);
  expect(!getPanel()?.get_parent().visible, `${situation}, the menu still has the mixer`);
  expect(
    title.text === 'Sound Output' && icon.icon_name === 'audio-headphones-symbolic',
    `${situation}, the menu is titled ${title.text}, with ${icon.icon_name}`,
  );
}

async function openMixer(input) {
  quickSettings.open({ animate: false });
  await waitForLayout();
  await input.click(getButton());
  const { menu } = output;
  await waitForFrame(() => menu.isOpen && menu.box.opacity === 255, 'the mixer to appear');
}

async function setMixerEnabled(enabled) {
  const settings = getAuroraSettings();
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'volume-mixer', enabled);
}

async function listsWhatPlays() {
  expectTexts(['No audio playing'], 'In silence');
  expect(!getButton().visible, 'The button shows in silence');

  const song = play('Music', 'Song');
  play('Browser');
  play('', 'Call');
  play('', '');
  play('Notification', 'Ding', true);
  control.emit('stream-added', nextId);
  expectTexts(['Music — Song', 'Browser', 'Call', 'Unknown'], 'With four applications');
  expect(getButton().visible, 'The button does not show while something plays');

  for (const stream of streams) stop(stream);
  expectTexts(['No audio playing'], 'After everything stopped');
  expect(!getButton().visible, 'The button still shows after everything stopped');

  announce(song);
  await setMixerEnabled(false);
  expect(!getButton() && !getPanel(), 'The mixer stays after its module is off');
  await setMixerEnabled(true);
  expectTexts(['Music — Song'], 'With an application that was already playing');
}

async function numbersEqualTitles() {
  const first = play('Music', 'Song');
  play('Browser');
  const second = play('Music', 'Song');
  expectTexts(
    ['Music — Song · Audio 1', 'Browser', 'Music — Song · Audio 2'],
    'With two equal titles',
  );
  const names = getItems().map((item) => getSlider(item).slider.accessible_name);
  expect(names[2] === 'Music — Song · Audio 2', `The sliders are called ${names}`);

  second.description = 'Another song';
  control.emit('stream-changed', second.id);
  expectTexts(['Music — Song', 'Browser', 'Music — Another song'], 'After the song changed');

  second.description = 'Song';
  control.emit('stream-changed', second.id);
  stop(first);
  expectTexts(['Browser', 'Music — Song'], 'After one of them stopped');
}

async function showsTheButtonWhenAsked(_input, settings) {
  settings.set_boolean(ALWAYS_SHOW_KEY, true);
  expect(getButton().visible, 'The button does not show in silence');
  settings.set_boolean(ALWAYS_SHOW_KEY, false);
  expect(!getButton().visible, 'The button still shows in silence');
}

async function sharesTheMenuWithTheDevices(input) {
  play('Music');
  expectDevices('Before the first click');

  await openMixer(input);
  const { _deviceSection: devices, menu } = output;
  expect(menu._headerTitle.text === 'Volume Mixer', `The title is ${menu._headerTitle.text}`);
  expect(getPanel().mapped && !devices.actor.visible, 'The menu does not show only the mixer');

  menu.close();
  await waitForFrame(() => !menu.actor.visible, 'the menu to close');
  expectDevices('After the menu closed');

  await openMixer(input);
  await setMixerEnabled(false);
  expectDevices('After the module was turned off');
}

async function changesTheVolume(input) {
  const stream = play('Music');
  expectSlider(1, 'high', 'Mute', 'At first');
  const { slider } = getSlider(getItems()[0]);

  slider.value = 0.5;
  expectSlider(0.5, 'medium', 'Mute', 'In the middle');
  expectRequests(stream, '0.50', 'In the middle');
  slider.value = 0;
  expectSlider(0, 'muted', 'Unmute', 'At the start');
  expectRequests(stream, '0.00,mute', 'At the start');
  slider.value = 0.3;
  expectSlider(0.3, 'low', 'Mute', 'After leaving the start');
  expectRequests(stream, '0.30,unmute', 'After leaving the start');

  stream.set_volume(0.8 * fullVolume);
  expectSlider(0.8, 'high', 'Mute', 'After the application changed its volume');
  expectRequests(stream, '', 'After the application changed its volume');

  await openMixer(input);
  const { _iconButton: icon } = getSlider(getItems()[0]);
  await input.click(icon);
  expectSlider(0, 'muted', 'Unmute', 'After a click on the icon');
  expectRequests(stream, 'mute', 'After a click on the icon');
  await input.click(icon);
  expectSlider(0.8, 'high', 'Mute', 'After another click');
  expectRequests(stream, 'unmute', 'After another click');

  await input.click(icon);
  slider.value = 0.6;
  expectSlider(0.6, 'medium', 'Mute', 'After moving the slider of a muted application');
  expectRequests(stream, 'mute,0.60,unmute', 'After moving the slider of a muted application');

  slider.value = 0;
  await input.click(icon);
  expectSlider(0.25, 'low', 'Mute', 'After a click at zero');
  expectRequests(stream, '0.00,mute,0.25,unmute', 'After a click at zero');
}

async function followsTheAmplification() {
  const stream = play('Music');
  const soundSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.sound' });
  const { slider } = getSlider(getItems()[0]);
  soundSettings.set_boolean(AMPLIFY_KEY, true);
  await waitForFrame(() => slider.maximum_value > 1.5, 'a longer slider');
  slider.value = 1.4;
  expectSlider(1.4, 'overamplified', 'Mute', 'Above 100%');
  expectRequests(stream, '1.40', 'Above 100%');

  soundSettings.set_boolean(AMPLIFY_KEY, false);
  await waitForFrame(() => slider.maximum_value === 1, 'a shorter slider');
  expectSlider(1, 'overamplified', 'Mute', 'With a shorter slider');
  expectRequests(stream, '', 'With a shorter slider');
}

async function limitsItsHeight(input) {
  play('Music');
  await openMixer(input);
  expect(getPanel().height < 100, `A single application takes ${getPanel().height} pixels`);
  for (let i = 0; i < 12; i++) play(`Application ${i}`);
  await waitForLayout();
  const { height } = getPanel();
  // The menu grows to its minimum height, and jumps to the natural one at the end.
  const [minimum] = getPanel().get_preferred_height(-1);
  expect(
    height === MAX_LIST_HEIGHT && minimum === MAX_LIST_HEIGHT,
    `Many applications take ${height} pixels, or ${minimum} while the menu opens`,
  );
}

async function leavesNoMenusBehind() {
  const stream = play('Music');
  play('Browser');
  const destroyed = [];
  for (const item of getItems())
    getSlider(item).menu.connect('destroy', () => destroyed.push(item));
  stop(stream);
  expect(destroyed.length === 1, `${destroyed.length} menus went away with the first application`);
  await setMixerEnabled(false);
  expect(destroyed.length === 2, `${destroyed.length} menus went away with the module`);
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  // The pointer starts in the hot corner, so the first motion would open the overview.
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  interfaceSettings.set_boolean('enable-hot-corners', false);
  const input = createInput();
  const settings = getAuroraSettings();
  output = await waitForFrame(findOutput, 'the volume slider of the Shell');
  control.get_sink_inputs = () => streams;

  await runScenarios(
    [
      listsWhatPlays,
      numbersEqualTitles,
      showsTheButtonWhenAsked,
      sharesTheMenuWithTheDevices,
      changesTheVolume,
      followsTheAmplification,
      limitsItsHeight,
      leavesNoMenusBehind,
    ],
    async (scenario) => {
      settings.reset(ALWAYS_SHOW_KEY);
      await setMixerEnabled(false);
      streams = [];
      await setMixerEnabled(true);
      // Without a sound server, the Shell hides it.
      output.show();
      // Over the panel, the pointer would open the menu that is below it.
      await input.moveTo([200, 200]);
      try {
        await scenario(input, settings);
      } finally {
        quickSettings.close({ animate: false });
      }
    },
  );
}
