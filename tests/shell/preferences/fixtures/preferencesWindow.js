import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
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
const { MODULE_CATALOG, getSections } = await import(dir.get_child('moduleCatalog.js').get_uri());

const [, contents] = dir.get_child('metadata.json').load_contents(null);
const metadata = JSON.parse(new globalThis.TextDecoder().decode(contents));
const preferences = new Preferences({ ...metadata, dir, path });
const settings = preferences.getSettings();
// The Shell opens its window with these.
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

const find = (root, type, property, value) =>
  walk(root).find((widget) => widget instanceof type && widget[property] === value);
const findRow = (title) => find(window, Adw.PreferencesRow, 'title', title);
const findAll = (type) => walk(window).filter((widget) => widget instanceof type);
const getItems = (model) =>
  Array.from({ length: model.get_n_items() }, (_, i) => model.get_item(i));

/** Waits until the window shows what the last changes made of it. */
async function settle(frames = 5) {
  const { promise, resolve } = Promise.withResolvers();
  window.add_tick_callback(() => {
    if (--frames > 0) return GLib.SOURCE_CONTINUE;

    resolve();
    return GLib.SOURCE_REMOVE;
  });
  await promise;
}

function checkPages() {
  const icons = Gtk.IconTheme.get_for_display(window.get_display());
  const pages = getItems(window.visible_page.get_ancestor(Adw.ViewStack).pages);
  const names = pages.map(({ name }) => name).join();
  check(names === [...getSections().map(({ id }) => id), 'about'].join(), `The pages are ${names}`);
  for (const { title, icon_name: iconName } of pages)
    check(icons.has_icon(iconName), `The page ${title} has no icon`);
  const { subtitle } = findRow('Website');
  check(subtitle === 'aurora.luminusos.org', `The website is ${subtitle}`);
}

async function checkSearch() {
  const [entry] = findAll(Gtk.SearchEntry);
  const results = findAll(Adw.Sidebar).find(({ placeholder }) => placeholder);
  const items = getItems(results.items);
  const getFound = () =>
    items.filter((item) => results.filter.match(item)).map(({ title }) => title);
  for (const [text, titles] of [
    ['  DÓCK size ', ['Maximum Icon Size']],
    ['frosted opacity', ['Glass Opacity']],
    ['nothing like this', []],
  ]) {
    entry.text = text;
    entry.emit('search-changed');
    check(getFound().join() === titles.join(), `“${text}” finds ${getFound().join()}`);
    check(results.get_mapped(), `“${text}” shows no results`);
  }

  const checkFocus = async (title, focused = title, frames) => {
    await settle(frames);
    const row = window.focus_widget.get_ancestor(Adw.PreferencesRow);
    check(row.title === focused, `“${title}” moves the focus to ${row.title}`);
    const [, bounds] = row.compute_bounds(window.visible_page);
    const bottom = bounds.get_y() + bounds.get_height();
    const isInSight = bounds.get_y() >= 0 && bottom <= window.visible_page.get_height();
    check(row.get_mapped() && isInSight, `“${title}” opens out of sight`);
  };
  const open = async (title, ...expected) => {
    results.emit(
      'activated',
      items.findIndex((item) => item.title === title),
    );
    await checkFocus(title, ...expected);
  };
  entry.text = 'weave';
  entry.emit('activate');
  await checkFocus('Icon Weave');
  await open('Icon Hover and Press Effects');
  await open('Custom Menu Commands');
  // The options of a module that is off stay out of sight.
  await open('Frost Thickness', 'Frosted Glass');

  // With animations, the page grows to its new size while the module opens.
  findRow('Aurora Menu').expanded = false;
  window.set_default_size(920, 400);
  await settle();
  const gtkSettings = Gtk.Settings.get_default();
  gtkSettings.gtk_enable_animations = true;
  await open('Custom Menu Commands', undefined, 60);
  gtkSettings.gtk_enable_animations = false;

  entry.text = '';
  entry.emit('search-changed');
  check(!results.get_mapped(), 'The results stay without a search');
}

async function checkNarrowWindow() {
  const [view] = findAll(Adw.NavigationSplitView);
  const pages = findAll(Adw.ViewSwitcherSidebar)[0];
  window.set_default_size(400, 600);
  await settle();
  check(view.collapsed, `A window of ${window.get_width()} pixels shows two columns`);
  check(pages.mode === Adw.SidebarMode.PAGE, 'The narrow window shows the list of a wide one');

  window.visible_page_name = 'privacy';
  check(view.show_content && view.content.title === 'Privacy', 'The new page does not show');
  const shortcuts = getItems(window.observe_controllers())
    .filter((controller) => controller instanceof Gtk.ShortcutController)
    .flatMap(getItems)
    .filter(({ trigger }) => trigger.to_string() === '<Control>f');
  const checkShortcut = async () => {
    shortcuts.some(({ action }) =>
      action.activate(Gtk.ShortcutActionFlags.EXCLUSIVE, window, null),
    );
    await settle();
    const isSearching = window.focus_widget?.get_ancestor(Gtk.SearchEntry);
    check(!view.show_content && isSearching, 'Ctrl+F does not start a search');
  };
  await checkShortcut();

  pages.emit('activated');
  check(view.show_content, 'The page that was already there does not show');
  window.set_default_size(920, 680);
  await settle();
  check(!view.collapsed, `A window of ${window.get_width()} pixels shows one column`);
  findRow('Privacy Panel').grab_focus();
  await checkShortcut();
}

function checkModules() {
  for (const { section, title, settingsKey, options = [] } of MODULE_CATALOG) {
    const page = find(window, Adw.PreferencesPage, 'name', section);
    const [type, property] =
      options.length > 0 ? [Adw.ExpanderRow, 'enable_expansion'] : [Adw.SwitchRow, 'active'];
    const row = find(page, type, 'title', title);
    check(row, `${title} is not in ${section}`);
    row[property] = !row[property];
    check(settings.get_boolean(settingsKey) === row[property], `${title} does not turn on or off`);
    for (const option of options)
      check(find(row, Adw.PreferencesRow, 'title', option.title), `${option.title} has no row`);
  }
}

function checkRows() {
  const hide = findRow('Hide Activities Button');
  hide.active = true;
  check(settings.get_boolean('aurora-menu-hide-activities'), 'A switch does nothing');

  findRow('Software Command').text = 'bazaar';
  check(settings.get_string('aurora-menu-app-store-command') === 'bazaar', 'A text does nothing');

  const size = findRow('Maximum Icon Size');
  const reset = find(size, Gtk.Button, 'tooltip_text', 'Reset to Default');
  check(!reset.sensitive, 'A setting with its default value can be reset');
  size.value = 40;
  check(settings.get_int('dock-icon-size') === 40 && reset.sensitive, 'A number does nothing');
  size.value = 200;
  check(settings.get_int('dock-icon-size') === 64, 'A number leaves its range');
  reset.emit('clicked');
  check(settings.get_user_value('dock-icon-size') === null, 'The number is not reset');

  const [hours, minutes] = walk(findRow('Dark Time')).filter(
    (widget) => widget instanceof Gtk.SpinButton,
  );
  hours.value = 21;
  minutes.value = 45;
  const time = ['hours', 'minutes'].map((unit) =>
    settings.get_int(`auto-theme-switcher-dark-${unit}`),
  );
  check(time.join(':') === '21:45', `The time is ${time.join(':')}`);

  const thickness = findRow('Frost Thickness');
  check(!thickness.visible, 'An option of another style shows');
  settings.set_string('shell-background-effects-style', 'custom');
  check(findRow('Style').selected === 2, 'A choice does not follow its setting');
  check(thickness.visible, 'An option of the style does not show');
  const scale = walk(thickness).find((widget) => widget instanceof Gtk.Scale);
  scale.emit('change-value', Gtk.ScrollType.JUMP, 9.6);
  check(settings.get_int('shell-background-effects-thickness') === 10, 'A slider does nothing');
  findRow('Style').selected = 1;
  check(settings.get_string('shell-background-effects-style') === 'glassy', 'A choice is ignored');

  const icons = walk(findRow('Menu Icon')).find((widget) => widget instanceof Gtk.MenuButton);
  icons.popup();
  find(icons.popover, Gtk.Button, 'tooltip_text', 'Luminus OS').emit('clicked');
  check(settings.get_string('aurora-menu-icon') === 'luminus', 'An icon does nothing');
  check(icons.tooltip_text === 'Luminus OS', `The icon is still ${icons.tooltip_text}`);
}

function checkShortcut() {
  const label = walk(findRow('Open Shortcut')).find(
    (widget) => widget instanceof Gtk.ShortcutLabel,
  );
  const button = label.get_ancestor(Gtk.Button);
  const keys = getItems(button.observe_controllers()).find(
    (controller) => controller instanceof Gtk.EventControllerKey,
  );
  const { SUPER_MASK, SHIFT_MASK } = Gdk.ModifierType;
  const press = (keyval, state = 0) => keys.emit('key-pressed', keyval, 0, state);
  const expectShortcut = (accelerator, text, situation) => {
    const stored = settings.get_strv('clipboard-history-shortcut').join();
    check(
      stored === accelerator && label.accelerator === accelerator && label.disabled_text === text,
      `${situation}, the shortcut is "${stored}" and shows "${label.accelerator || label.disabled_text}"`,
    );
  };

  press(Gdk.KEY_b, SUPER_MASK);
  expectShortcut('', 'Disabled', 'Before a click');
  button.emit('clicked');
  press(Gdk.KEY_b);
  expectShortcut('', 'Press a shortcut…', 'After a key alone');
  press(Gdk.KEY_b, SUPER_MASK | SHIFT_MASK);
  expectShortcut('<Shift><Super>b', 'Disabled', 'After Shift+Super+B');
  button.emit('clicked');
  press(Gdk.KEY_Escape);
  expectShortcut('<Shift><Super>b', 'Disabled', 'After Escape');
  button.emit('clicked');
  button.emit('clicked');
  expectShortcut('<Shift><Super>b', 'Disabled', 'After two clicks');
  button.emit('clicked');
  press(Gdk.KEY_BackSpace);
  expectShortcut('', 'Disabled', 'After Backspace');
}

function checkCommands() {
  const key = 'aurora-menu-custom-items';
  const expectCommands = (commands, situation) => {
    const stored = settings.get_strv(key).join();
    check(stored === commands.join(), `${situation}, the commands are ${stored}`);
  };
  const click = (tooltip, root = window.visible_dialog) =>
    find(root, Gtk.Button, 'tooltip_text', tooltip).emit('clicked');
  const row = findRow('Custom Menu Commands');
  click('Manage Commands', row);
  const manager = window.visible_dialog;
  check(find(manager, Adw.ActionRow, 'title', 'No commands yet'), 'An empty list says nothing');

  const fill = (name, command) => {
    const { visible_dialog: dialog } = window;
    find(dialog, Adw.EntryRow, 'title', 'Name').text = name;
    find(dialog, Adw.EntryRow, 'title', 'Command').text = command;
    const message = walk(dialog).find(
      (widget) => widget instanceof Gtk.Label && widget.has_css_class('error'),
    );
    return { save: dialog.default_widget, error: message.visible ? message.label : '' };
  };
  for (const [name, command, problem] of [
    ['', '', ''],
    ['Files', '', ''],
    ['', 'nautilus', ''],
    ['A|B', 'nautilus', 'The name cannot contain “|”'],
    ['Files', '"nautilus', 'Enter a program name and check that all quotes are closed.'],
  ]) {
    click('Add Command', manager);
    const { save, error } = fill(name, command);
    check(!save.sensitive && error === problem, `“${name}” and “${command}” say “${error}”`);
    window.visible_dialog.force_close();
  }
  for (const [name, command] of [
    ['Files', 'nautilus'],
    ['Terminal', 'kgx --tab'],
    ['Editor', 'gnome-text-editor'],
  ]) {
    click('Add Command', manager);
    fill(` ${name} `, ` ${command} `).save.emit('clicked');
  }
  const [files, terminal, editor] = [
    'Files | nautilus',
    'Terminal | kgx --tab',
    'Editor | gnome-text-editor',
  ];
  expectCommands([files, terminal, editor], 'After three additions');
  check(row.subtitle === '3 custom commands', `The row says ${row.subtitle}`);

  const getRow = (name) => find(manager, Adw.ActionRow, 'title', name);
  const isSensitive = (name, tooltip) =>
    find(getRow(name), Gtk.Button, 'tooltip_text', tooltip).sensitive;
  check(!isSensitive('Files', 'Move Up'), 'The first command goes up');
  check(!isSensitive('Editor', 'Move Down'), 'The last command goes down');
  click('Move Down', getRow('Files'));
  expectCommands([terminal, files, editor], 'After moving the first one down');
  click('Move Up', getRow('Editor'));
  expectCommands([terminal, editor, files], 'After moving the last one up');

  click('Edit Command', getRow('Editor'));
  fill('Notes', 'gnome-text-editor').save.emit('clicked');
  expectCommands([terminal, 'Notes | gnome-text-editor', files], 'After a new name');
  for (const [answer, remaining] of [
    ['Cancel', [terminal, 'Notes | gnome-text-editor', files]],
    ['Remove', ['Notes | gnome-text-editor', files]],
  ]) {
    click('Remove Command', getRow('Terminal'));
    find(window.visible_dialog, Gtk.Button, 'label', answer).emit('clicked');
    expectCommands(remaining, `After the answer “${answer}”`);
  }
  manager.force_close();
}

try {
  await preferences.fillPreferencesWindow(window);
  window.present();
  await new Promise((resolve) => {
    GLib.idle_add(GLib.PRIORITY_LOW, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
  checkPages();
  await checkSearch();
  await checkNarrowWindow();
  checkRows();
  checkShortcut();
  checkCommands();
  checkModules();
} catch (error) {
  failures.push(`${error}\n${error.stack}`);
}
window.destroy();
globalThis.print(failures.length > 0 ? failures.join('\n') : 'PREFERENCES_PASS');
System.exit(0);
