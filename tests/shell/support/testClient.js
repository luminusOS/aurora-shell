import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { waitForFrame } from './testUtils.js';

const CLIENT_SOURCE = `
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const [appId, title] = ARGV;
GLib.set_prgname(appId);
Gtk.init();

const loop = new GLib.MainLoop(null, false);
const window = new Gtk.Window({ title, default_width: 300, default_height: 200 });
const entry = new Gtk.Entry();
entry.connect('changed', () => {
  window.title = entry.text;
});
window.child = entry;
const titles = new Gio.DataInputStream({ base_stream: new GioUnix.InputStream({ fd: 0 }) });
const readTitle = () =>
  titles.read_line_async(GLib.PRIORITY_DEFAULT, null, (_stream, result) => {
    const [line] = titles.read_line_finish_utf8(result);
    if (line === null) {
      loop.quit();
      return;
    }
    window.title = line;
    readTitle();
  });

window.connect('close-request', () => loop.quit());
window.present();
readTitle();
loop.run();
`;

/** The Shell's test runner ignores the X11 windows of any other program. */
export const X11_APP_ID = 'Gnome-shell-perf-helper';

/**
 * Opens the window of a client, for what the test windows of the Shell do not allow: to choose the
 * application id, the title and the windowing system. The title becomes what is typed in the window.
 */
export async function openClientWindow({ appId, title, backend = 'wayland' }) {
  const path = GLib.build_filenamev([GLib.get_tmp_dir(), 'aurora-test-client.js']);
  GLib.file_set_contents(path, CLIENT_SOURCE);

  const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.STDIN_PIPE });
  launcher.setenv('GDK_BACKEND', backend, true);
  launcher.setenv('GSK_RENDERER', 'cairo', true);
  const process = launcher.spawnv(['gjs', '-m', path, appId, title]);
  const titles = new Gio.DataOutputStream({ base_stream: process.get_stdin_pipe() });
  const window = await waitForFrame(
    () =>
      global.display
        .list_all_windows()
        .find(
          (candidate) =>
            candidate.get_pid() === Number(process.get_identifier()) &&
            candidate.get_frame_rect().width > 0,
        ),
    `the window of ${appId}`,
  );

  return {
    window,
    process,
    setTitle(newTitle) {
      titles.put_string(`${newTitle}\n`, null);
    },
    async close() {
      window.delete(global.get_current_time());
      await waitForFrame(
        () => !global.display.list_all_windows().includes(window),
        `the window of ${appId} to close`,
      );
    },
  };
}
