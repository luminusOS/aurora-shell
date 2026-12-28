import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Mtk from 'gi://Mtk';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import {
  capture,
  copyImage,
  createImage,
  getClipboardManager,
  listTexts,
  openPanel,
  runClipboardScenarios,
  setClipboardEnabled,
  waitForClipboardHistory,
  waitForEntry,
} from '../support/clipboard.js';
import { createInput } from '../support/input.js';
import { openClientWindow } from '../support/testClient.js';
import {
  ensureOverviewHidden,
  expect,
  EXTENSION_UUID,
  getAuroraSettings,
  waitForCondition,
  waitForExtension,
  waitForFrame,
  waitForTiming,
} from '../support/testUtils.js';

const SIGCONT = 18;
const SIGSTOP = 19;
const AUTO_PASTE_KEY = 'clipboard-history-auto-paste';
const PERSIST_KEY = 'clipboard-history-persist';

let input = null;

async function eachHistoryHasItsFolder() {
  const readLog = (root) => {
    const folder = GLib.build_filenamev([root, 'aurora-shell', EXTENSION_UUID]);
    const [, contents] = GLib.file_get_contents(`${folder}/clipboard-history.log`);
    return new globalThis.TextDecoder().decode(contents);
  };

  for (const persist of [false, true]) {
    getAuroraSettings().set_boolean(PERSIST_KEY, persist);
    await waitForClipboardHistory();
    const text = persist ? 'kept' : 'only for this session';
    await capture(text);
    await setClipboardEnabled(false);
    await setClipboardEnabled(true);
    expect(listTexts().join() === text, `The history has "${listTexts()}" instead of "${text}"`);
  }

  const kept = readLog(GLib.get_user_data_dir());
  const session = readLog(GLib.get_user_runtime_dir());
  expect(kept.includes('kept'), 'The history is not in the folder for data');
  expect(
    session.includes('only for this session'),
    'The history of the session is not in its folder',
  );
  expect(!kept.includes('only for this session'), 'The history of the session outlives it');
}

/** The Shell disables Aurora while the session is locked. */
async function lockAndUnlock() {
  const { screenShield, sessionMode } = Main;
  const waitUntil = (locked) =>
    waitForCondition({
      evaluate: () =>
        screenShield.active === locked && (sessionMode.currentMode === 'unlock-dialog') === locked,
      signals: [
        [screenShield, 'active-changed'],
        [sessionMode, 'updated'],
      ],
      description: `the session to be ${locked ? 'locked' : 'unlocked'}`,
    });

  screenShield.activate(false);
  await waitUntil(true);
  // The Shell does this once the password is right.
  screenShield._continueDeactivate(false);
  await waitUntil(false);
  await waitForExtension(EXTENSION_UUID);
  await waitForClipboardHistory();
}

async function everythingWorksAfterUnlocking() {
  const { monitors, primaryIndex } = Main.layoutManager;
  const index = monitors.findIndex((_monitor, position) => position !== primaryIndex);
  expect(index >= 0, 'This needs a second monitor');
  await capture('before');

  const { window, close } = await openClientWindow({ appId: 'org.example.Alpha', title: 'Alpha' });
  try {
    window.move_to_monitor(index);
    window.maximize();
    await waitForCondition({
      evaluate: () => window.get_monitor() === index && window.is_maximized(),
      signals: [
        [window, 'size-changed'],
        [global.display, 'window-entered-monitor'],
      ],
      description: 'the window to fill the second monitor',
    });
    await lockAndUnlock();
    await capture('after');
    expect(listTexts().join() === 'after,before', `The history has "${listTexts()}"`);

    const { x, y, width, height } = monitors[index];
    await input.moveTo([x + width / 2, y + height / 2]);
    await input.press(Clutter.KEY_F8, Clutter.KEY_Super_L);
    const { panel } = getClipboardManager();
    expect(panel?.get_paint_visibility(), 'The shortcut does not show the panel');
    const area = new Mtk.Rectangle({
      x: panel.x,
      y: panel.y,
      width: panel.width,
      height: panel.height,
    });
    expect(
      Main.layoutManager.getWorkAreaForMonitor(index).contains_rect(area),
      `The panel is not in the monitor of the pointer: ${panel.x},${panel.y}`,
    );
  } finally {
    await close();
  }
}

async function chosenTextIsPasted() {
  const settings = getAuroraSettings();
  const client = await openClientWindow({ appId: 'org.example.Alpha', title: 'Alpha' });
  const { window, process } = client;
  const choose = async (...texts) => {
    await openPanel(...texts);
    await input.press(Clutter.KEY_Return);
  };
  const expectTitle = async (title, action) => {
    await waitForTiming(200, 'negative assertion that nothing is pasted');
    expect(window.title === title, `${action}: the window has "${window.title}"`);
  };
  const waitForTitle = (title) =>
    waitForCondition({
      evaluate: () => window.title === title,
      signals: [[window, 'notify::title']],
      description: `the window to have "${title}"`,
    });

  try {
    await waitForFrame(() => Main.inputMethod.currentFocus, 'the window to accept text');

    settings.set_boolean(AUTO_PASTE_KEY, false);
    await choose('not pasted');
    await expectTitle('Alpha', 'Choosing a text without automatic paste');

    settings.set_boolean(AUTO_PASTE_KEY, true);
    copyImage(createImage(0x3366ccff));
    await waitForEntry('Image');
    await choose();
    await expectTitle('Alpha', 'Choosing an image');

    await choose('pasted');
    await waitForTitle('pasted');
    process.send_signal(SIGSTOP);
    await choose(' later');
    await expectTitle('pasted', 'Choosing a text for a busy application');
    process.send_signal(SIGCONT);
    await waitForTitle('pasted later');

    const { workspace_manager: workspaces } = global;
    const previous = workspaces.get_active_workspace();
    const empty = workspaces.append_new_workspace(true, global.get_current_time());
    await Scripting.waitLeisure();
    await choose('for no window');
    await expectTitle('pasted later', 'Choosing a text in an empty workspace');
    expect(workspaces.get_active_workspace() === empty, 'Choosing a text left the workspace');
    previous.activate(global.get_current_time());
  } finally {
    settings.reset(AUTO_PASTE_KEY);
    await client.close();
  }
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  const settings = getAuroraSettings();
  settings.set_strv('clipboard-history-shortcut', ['<Super>F8']);
  settings.set_boolean(PERSIST_KEY, true);

  // The pointer starts in the hot corner, so the first motion would open the overview.
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  interfaceSettings.set_boolean('enable-hot-corners', false);
  input = createInput();
  await input.moveTo([200, 100]);

  await runClipboardScenarios([
    eachHistoryHasItsFolder,
    everythingWorksAfterUnlocking,
    chosenTextIsPasted,
  ]);
}
