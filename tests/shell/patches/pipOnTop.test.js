/* eslint camelcase: ["error", { properties: "never", allow: ["^script_"] }] */

import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import { openClientWindow } from '../support/testClient.js';
import {
  ensureOverviewHidden,
  EXTENSION_UUID,
  getAuroraSettings,
  waitForCondition,
  waitForExtension,
} from '../support/testUtils.js';

export var METRICS = {};

export function init() {
  Scripting.defineScriptEvent('pipFollowsTitle', 'The title decides which windows are pinned');
  Scripting.defineScriptEvent('pipRestoresState', 'Only what the module changed is undone');
  Scripting.defineScriptEvent('pipFollowsModule', 'Disabling the module releases its windows');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();

  const auroraSettings = getAuroraSettings();
  const client = await openClientWindow({ appId: 'aurora-test-player', title: 'Video' });
  const { window } = client;
  const describe = () => `above=${window.is_above()} sticky=${window.is_on_all_workspaces()}`;
  const expect = (expected, description) => {
    if (describe() !== expected)
      throw new Error(`${description}: expected ${expected}, got ${describe()}`);
  };
  const changeTitle = async (title) => {
    client.setTitle(title);
    await waitForCondition({
      evaluate: () => window.get_title() === title,
      signals: [[window, 'notify::title']],
      description: `the title "${title}"`,
    });
  };

  try {
    expect('above=false sticky=false', 'A regular window');
    await changeTitle('Video - Picture-in-Picture');
    expect('above=true sticky=true', 'A Picture-in-Picture window');
    window.unmake_above();
    expect('above=true sticky=true', 'A Picture-in-Picture window that something else lowered');
    window.unstick();
    expect('above=true sticky=true', 'A Picture-in-Picture window that something else unstuck');
    await changeTitle('Video');
    expect('above=false sticky=false', 'A window that is no longer Picture-in-Picture');
    Scripting.scriptEvent('pipFollowsTitle');

    window.make_above();
    await changeTitle('Picture in picture');
    expect('above=true sticky=true', 'A window that was already above');
    await changeTitle('Video');
    expect('above=true sticky=false', 'The state from before Picture-in-Picture');
    window.unmake_above();
    Scripting.scriptEvent('pipRestoresState');

    await changeTitle('Picture-in-Picture');
    auroraSettings.set_boolean('module-pip-on-top', false);
    expect('above=false sticky=false', 'A disabled module');
    auroraSettings.set_boolean('module-pip-on-top', true);
    expect('above=true sticky=true', 'A module enabled after the window opened');
    Scripting.scriptEvent('pipFollowsModule');

    // Mutter aborts if a window goes back to all workspaces while it closes.
    let closing = null;
    window.connect('unmanaging', () => {
      window.unstick();
      closing = describe();
    });
    await client.close();
    if (closing !== 'above=true sticky=false')
      throw new Error(`The module goes on with a closing window: ${closing}`);
  } finally {
    auroraSettings.reset('module-pip-on-top');
    client.process.force_exit();
  }
}

export function script_pipFollowsTitle() {
  return true;
}

export function script_pipRestoresState() {
  return true;
}

export function script_pipFollowsModule() {
  return true;
}
