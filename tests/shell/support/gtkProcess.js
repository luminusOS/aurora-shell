import GIRepository from 'gi://GIRepository?version=3.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { EXTENSION_UUID } from './testUtils.js';

/** Runs a script in a process of its own, because GTK cannot run in the Shell. */
export async function runGtkScript(script, args, environment = {}) {
  const { path } = Main.extensionManager.lookup(EXTENSION_UUID);
  const launcher = new Gio.SubprocessLauncher({
    flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE,
  });
  // The preferences of extensions need a library that comes with the Shell.
  const libraries = GIRepository.Repository.dup_default().get_search_path();
  const variables = {
    GI_TYPELIB_PATH: libraries.map((directory) => `${directory}/girepository-1.0`).join(':'),
    LD_LIBRARY_PATH: libraries.join(':'),
    GDK_BACKEND: 'wayland',
    // Libadwaita reads settings through xdg-desktop-portal, which GDK_DEBUG=no-portals does not
    // cover. A portal backend that never answers stalls the window for the 25 s D-Bus timeout.
    ADW_DISABLE_PORTAL: '1',
    GSETTINGS_SCHEMA_DIR: [`${path}/schemas`, GLib.getenv('GSETTINGS_SCHEMA_DIR')]
      .filter(Boolean)
      .join(':'),
    ...environment,
  };
  for (const [name, value] of Object.entries(variables)) launcher.setenv(name, value, true);

  const process = launcher.spawnv(['gjs', '-m', script.get_path(), ...args]);
  return new Promise((resolve, reject) => {
    process.communicate_utf8_async(null, null, (_source, result) => {
      try {
        resolve(process.communicate_utf8_finish(result)[1]);
      } catch (error) {
        reject(error);
      }
    });
  });
}
