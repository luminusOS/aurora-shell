import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { runGtkScript } from '../support/gtkProcess.js';
import { EXTENSION_UUID, expect, waitForExtension } from '../support/testUtils.js';

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  const script = Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .resolve_relative_path('fixtures/preferencesWindow.js');
  const { path } = Main.extensionManager.lookup(EXTENSION_UUID);
  const output = await runGtkScript(script, [path], {
    // Changes stay in that process, and the Shell keeps its settings.
    GSETTINGS_BACKEND: 'memory',
    LC_ALL: 'C.UTF-8',
  });
  expect(output.includes('PREFERENCES_PASS'), output);
}
