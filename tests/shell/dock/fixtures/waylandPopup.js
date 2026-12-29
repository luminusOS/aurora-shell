import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

Gtk.init();
const loop = new GLib.MainLoop(null, false);
const window = new Gtk.Window({
  default_width: 320,
  default_height: 240,
  title: 'Aurora Wayland Popup Test',
});
const anchor = new Gtk.Button({ label: 'Popup anchor' });
const content = new Gtk.Label({ label: 'Application popup' });
const popup = new Gtk.Popover({ child: content });
popup.set_parent(anchor);
window.set_child(anchor);
window.connect('close-request', () => loop.quit());
window.present();

// Each line is a height for the popup, which opens with the first one.
const heights = new Gio.DataInputStream({ base_stream: new GioUnix.InputStream({ fd: 0 }) });
const readHeight = () =>
  heights.read_line_async(GLib.PRIORITY_DEFAULT_IDLE, null, (_stream, result) => {
    const [line] = heights.read_line_finish_utf8(result);
    if (line === null) {
      loop.quit();
      return;
    }
    content.height_request = Number(line);
    popup.popup();
    readHeight();
  });
readHeight();
loop.run();
