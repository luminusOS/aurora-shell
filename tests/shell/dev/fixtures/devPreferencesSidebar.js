import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import System from 'system';

const EXTENSIONS_RESOURCE = '/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource';

const [path] = globalThis.ARGV;
const dir = Gio.File.new_for_path(path);
Gio.Resource.load(EXTENSIONS_RESOURCE)._register();
Adw.init();
Gtk.Settings.get_default().gtk_enable_animations = false;

const { default: Preferences } = await import(dir.get_child('prefs.js').get_uri());
const [, contents] = dir.get_child('metadata.json').load_contents(null);
const metadata = JSON.parse(new globalThis.TextDecoder().decode(contents));
const preferences = new Preferences({ ...metadata, dir, path });
const window = new Adw.PreferencesWindow({ title: metadata.name, search_enabled: false });
const failures = [];

function check(condition, message) {
  if (!condition) failures.push(message);
}

function walk(widget) {
  const found = [widget];
  for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
    found.push(...walk(child));
  return found;
}

const getItems = (model) =>
  Array.from({ length: model.get_n_items() }, (_, i) => model.get_item(i));

try {
  await preferences.fillPreferencesWindow(window);
  window.present();
  await new Promise((resolve) => {
    GLib.idle_add(GLib.PRIORITY_LOW, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });

  const allWidgets = walk(window);
  const pagesSidebar = allWidgets.find((widget) => widget instanceof Adw.ViewSwitcherSidebar);
  const bottomSidebar = allWidgets.find(
    (widget) =>
      widget instanceof Adw.Sidebar &&
      !widget.placeholder &&
      widget.get_ancestor(Adw.ViewSwitcherSidebar.$gtype) === null &&
      getItems(widget.items).some(({ title }) => title === 'Developer Tools'),
  );
  check(pagesSidebar, 'Main sidebar not found');
  check(bottomSidebar, 'Pinned Developer Tools sidebar item not found');

  if (pagesSidebar && bottomSidebar) {
    const upperItems = getItems(pagesSidebar.stack.pages);
    const devItem = getItems(bottomSidebar.items)[0];
    check(
      upperItems.some(({ name }) => name === 'devtools'),
      'Developer Tools page missing from stack',
    );
    check(pagesSidebar.filter !== null, 'Main sidebar does not filter out Developer Tools');
    const upperLabels = walk(pagesSidebar)
      .filter((widget) => widget instanceof Gtk.Label)
      .map((label) => label.label);
    check(
      !upperLabels.includes('Developer Tools'),
      'Developer Tools should not appear in the upper sidebar list',
    );
    check(devItem && devItem.title === 'Developer Tools', 'Bottom sidebar item title mismatch');

    const [, upperBounds] = pagesSidebar.compute_bounds(window);
    const [, bottomBounds] = bottomSidebar.compute_bounds(window);
    check(
      bottomBounds.get_y() >= upperBounds.get_y() + upperBounds.get_height(),
      `Developer Tools (${bottomBounds.get_y()}) is not below the main sidebar (${upperBounds.get_y() + upperBounds.get_height()})`,
    );

    bottomSidebar.emit('activated', 0);
    check(window.visible_page_name === 'devtools', 'Activating bottom item did not open devtools');
    check(bottomSidebar.selected === 0, 'Bottom item did not stay selected when devtools is open');

    window.visible_page_name = 'dock';
    check(
      bottomSidebar.selected === Gtk.INVALID_LIST_POSITION,
      'Bottom item stayed selected after leaving devtools',
    );
  }
} catch (error) {
  failures.push(`${error}\n${error.stack}`);
}

window.destroy();
globalThis.print(failures.length > 0 ? failures.join('\n') : 'DEV_SIDEBAR_PASS');
System.exit(0);
