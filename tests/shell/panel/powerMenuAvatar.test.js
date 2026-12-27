import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  changeSettings,
  expect,
  EXTENSION_UUID,
  waitForExtension,
  waitForFrame,
} from '../support/testUtils.js';

const findPowerMenu = () =>
  Main.panel.statusArea.quickSettings.menu._grid
    .get_children()
    .find((item) => item.constructor.name === 'SystemItem')?.menu;

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  const { box, _header: header } = await waitForFrame(findPowerMenu, 'the power menu');
  const countAvatars = () =>
    box.get_children().filter((child) => child.has_style_class_name('aurora-power-menu-avatar'))
      .length;

  for (const isEnabled of [true, false, true, false]) {
    changeSettings({ 'module-power-menu-avatar': isEnabled });
    const situation = `The module that is ${isEnabled ? 'on' : 'off'}`;
    expect(countAvatars() === Number(isEnabled), `${situation} has ${countAvatars()} avatars`);
    expect(header.visible !== isEnabled, `${situation} has the wrong header`);
  }
}
