import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import { waitForFrame } from './testUtils.js';

/** Opens a window of the Shell's helper and waits until it has settled. */
export async function openWindow(params = {}) {
  const previous = new Set(global.get_window_actors());
  await Scripting.createTestWindow({ width: 300, height: 200, ...params });
  await Scripting.waitTestWindows();
  const { meta_window: window } = await waitForFrame(
    () =>
      global
        .get_window_actors()
        .find((actor) => !previous.has(actor) && actor.mapped && !Main.wm._mapping.has(actor)),
    'the test window',
  );
  return window;
}

export async function closeWindows() {
  await Scripting.destroyTestWindows();
  await waitForFrame(
    () => global.display.list_all_windows().length === 0,
    'the test windows to close',
  );
}

export function showWorkspace(index) {
  global.workspace_manager.get_workspace_by_index(index).activate(global.get_current_time());
}
