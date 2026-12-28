import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';

import { createInput } from '../support/input.js';
import {
  ensureOverviewHidden,
  EXTENSION_UUID,
  expect,
  getAuroraModule,
  getAuroraSettings,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../support/testUtils.js';

const FAVORITES = ['org.gnome.Settings.desktop'];
const STORAGE = {
  get_name: () => 'Storage',
  get_icon: () => Gio.ThemedIcon.new('drive-harddisk'),
  get_mount: () => null,
  can_eject: () => true,
};
const AWAY = [200, 200];
const PROFILES = { subtle: 1.05, balanced: 1.1, expressive: 1.15 };

const settings = getAuroraSettings();
const themeContext = St.ThemeContext.get_for_stage(global.stage);
let input = null;

const getDash = () => getAuroraModule('dock').docks[0].dash;
const getBaseIcon = ({ child }) => child?.icon || child?._delegate?.icon;
const getBin = (item) => getBaseIcon(item)._iconBin;

/** An application, external storage and Show Apps. */
function getItems() {
  const { _box: box, _dashContainer: container } = getDash();
  return [...box.get_children(), ...container.get_children()].filter(getBaseIcon);
}

async function waitForItems(position = 'bottom') {
  await waitForFrame(() => getDash()._position === position, `a dock at the ${position}`);
  getDash()._fixedItems._syncStorage([STORAGE]);
  await waitForFrame(() => getItems().length === 3, 'all icons');
  await waitForFrame(
    () => getItems().every((item) => item.scale_x === 1 && !item.get_transition('scale-x')),
    'the icons to show',
  );
  await waitForLayout();
  await waitForLayout();
}

function waitForLook(item, [scaleX, scaleY, opacity = 255], description) {
  const bin = getBin(item);
  const isClose = (value, expected) => Math.abs(value - expected) < 0.001;
  return waitForFrame(
    () =>
      isClose(bin.scale_x, scaleX) &&
      isClose(bin.scale_y, scaleY) &&
      bin.opacity === opacity &&
      !bin.get_transition('scale-x'),
    `${description} (${scaleX}, ${scaleY}, ${opacity})`,
  ).catch((error) => {
    throw new Error(`${error.message}: ${bin.scale_x}, ${bin.scale_y}, ${bin.opacity}`);
  });
}

async function growsUnderThePointer() {
  const items = getItems();
  for (const [index, [profile, scale]] of Object.entries(PROFILES).entries()) {
    settings.set_string('dock-motion-profile', profile);
    const { [index]: item } = items;
    await input.hover(item.child);
    await waitForLook(item, [scale, scale], `an icon to grow in the ${profile} profile`);
    for (const other of items)
      expect(other === item || getBin(other).scale_x === 1, 'Another icon grows too');
    await input.moveTo(AWAY);
    await waitForLook(item, [1, 1], 'the icon to return to its size');
  }
}

async function growsAwayFromTheEdge() {
  settings.set_string('dock-motion-profile', 'expressive');
  try {
    for (const position of ['bottom', 'left', 'right']) {
      settings.set_string('dock-position', position);
      await waitForItems(position);
      const [item] = getItems();
      const getEdges = () => {
        const [left, top] = getBin(item).get_transformed_position();
        const [width, height] = getBin(item).get_transformed_size();
        return { left, right: left + width, top, bottom: top + height };
      };
      await input.moveTo(AWAY);
      await waitForLook(item, [1, 1], 'the icon to rest');
      const before = getEdges();
      await input.hover(item.child);
      await waitForLook(item, [1.15, 1.15], `an icon to grow at the ${position}`);
      const after = getEdges();
      expect(Math.abs(after[position] - before[position]) < 0.1, `It leaves the ${position}`);
      const inwards = { bottom: 'top', left: 'right', right: 'left' }[position];
      expect(Math.abs(after[inwards] - before[inwards]) > 5, `It grows out of the ${position}`);
      expect(!getDash()._box.clip_to_allocation, 'The dash cuts the icon');

      input.setButton('PRESSED');
      const pressed = position === 'bottom' ? [1.15, 1.15 * 0.88] : [1.15 * 0.88, 1.15];
      await waitForLook(item, pressed, `the icon to shrink towards the ${position}`);
      await input.moveTo(AWAY);
      input.setButton('RELEASED');
    }
  } finally {
    settings.reset('dock-position');
    await waitForItems();
  }
}

async function answersToClicks() {
  const [item] = getItems();
  const { child: button } = item;
  let clicks = 0;
  button.activate = () => clicks++;
  const press = async (profile, look, description) => {
    settings.set_string('dock-motion-profile', profile);
    const scale = PROFILES[profile];
    await input.hover(button);
    await waitForLook(item, [scale, scale], 'the icon to grow');
    input.setButton('PRESSED');
    await waitForFrame(() => button.pressed, 'the button to go down');
    await waitForTiming(200, 'negative check: longer than the animation');
    await waitForLook(item, look, description);
    input.setButton('RELEASED');
    await waitForFrame(() => !button.pressed, 'the button to come up');
    await waitForLook(item, [scale, scale], 'the icon to come up');
    await input.moveTo(AWAY);
  };

  try {
    await press('subtle', [1.05, 1.05, 240], 'the icon to dim');
    await press('balanced', [1.1, 1.1 * 0.92], 'the icon to shrink');
    Object.defineProperty(button.app, 'state', {
      configurable: true,
      value: Shell.AppState.RUNNING,
    });
    await press('balanced', [1.1, 1.1], 'the icon of a running application to stay');
    await press('expressive', [1.15, 1.15 * 0.88], 'the icon of a running application to shrink');
    expect(clicks === 4, `${clicks} of 4 clicks reach the icon`);

    await input.hover(button);
    input.setButton('PRESSED', Clutter.BUTTON_MIDDLE);
    await waitForTiming(300, 'negative check: longer than the animation');
    await waitForLook(item, [1.15, 1.15], 'the icon to stay under another button');
    input.setButton('RELEASED', Clutter.BUTTON_MIDDLE);
  } finally {
    delete button.activate;
    delete button.app.state;
  }
}

async function staysStillWithoutAnimations() {
  const [item] = getItems();
  const stSettings = St.Settings.get();
  stSettings.inhibit_animations();
  try {
    await input.hover(item.child);
    await waitForTiming(300, 'negative check: longer than the animation');
    await waitForLook(item, [1, 1], 'the icon to stay');
  } finally {
    stSettings.uninhibit_animations();
  }
}

async function staysSharp() {
  const expectTextures = (scale) => {
    for (const item of getItems()) {
      const { iconSize, _iconBin: bin } = getBaseIcon(item);
      const { icon_size: textureSize, width, height } = bin.child;
      const size = iconSize * themeContext.scale_factor;
      expect(
        textureSize === iconSize * scale && width === size && height === size,
        `${item} loads ${textureSize} px and takes ${width}×${height} for ${iconSize} px`,
      );
    }
  };
  await waitForLayout();
  expectTextures(2);

  global.settings.set_strv('favorite-apps', []);
  global.settings.set_strv('favorite-apps', FAVORITES);
  settings.set_int('dock-icon-size', 48);
  await waitForItems();
  await waitForFrame(() => getBaseIcon(getItems()[0]).iconSize === 48, 'the icons to shrink');
  expectTextures(2);

  settings.set_boolean('dock-motion-enabled', false);
  await waitForLayout();
  expectTextures(1);
  // The icons of a screen in the physical layout mode are larger than their size.
  themeContext.scale_factor = 2;
  await waitForLayout();
  settings.set_boolean('dock-motion-enabled', true);
  await waitForLayout();
  expectTextures(2);
}

async function endsWhenTurnedOff() {
  const [item] = getItems();
  await input.hover(item.child);
  await waitForLook(item, [1.05, 1.05], 'the icon to grow');
  settings.set_boolean('dock-motion-enabled', false);
  await waitForLook(item, [1, 1], 'the icon to rest');
  expect(getDash()._box.clip_to_allocation, 'The dash no longer clips its icons');
  await input.moveTo(AWAY);
  await input.hover(item.child);
  await waitForTiming(300, 'negative check: longer than the animation');
  await waitForLook(item, [1, 1], 'the icon to stay');

  settings.set_boolean('dock-motion-enabled', true);
  await waitForLook(item, [1.05, 1.05], 'the icon that is already under the pointer to grow');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  interfaceSettings.set_boolean('enable-hot-corners', false);
  global.settings.set_strv('favorite-apps', FAVORITES);
  settings.set_boolean('dock-always-show', true);
  await ensureOverviewHidden();
  input = createInput();

  await runScenarios(
    [
      growsUnderThePointer,
      growsAwayFromTheEdge,
      answersToClicks,
      staysStillWithoutAnimations,
      staysSharp,
      endsWhenTurnedOff,
    ],
    async (scenario) => {
      await input.moveTo(AWAY);
      await waitForItems();
      try {
        await scenario();
      } finally {
        themeContext.scale_factor = 1;
        for (const key of ['dock-motion-enabled', 'dock-motion-profile', 'dock-icon-size'])
          settings.reset(key);
      }
    },
  );
}
