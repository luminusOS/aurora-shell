import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { getSections, MODULE_CATALOG, type ModuleManifest } from '~/moduleCatalog.ts';
import { ABOUT_PAGE, createAboutPage } from '~/preferences/aboutPage.ts';
import { buildOptionRow } from '~/preferences/optionRows.ts';
import type { SearchableRow } from '~/preferences/settingsSearch.ts';
import { addSidebar } from '~/preferences/sidebar.ts';

export default class AuroraShellPreferences extends ExtensionPreferences {
  override fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
    const iconTheme = Gtk.IconTheme.get_for_display(window.get_display());
    iconTheme.add_search_path(`${this.path}/icons`);

    const settings = this.getSettings();
    const rows: SearchableRow[] = [];
    for (const { id, title, iconName } of getSections()) {
      const page = new Adw.PreferencesPage({ name: id, title, icon_name: iconName });
      const group = new Adw.PreferencesGroup();
      const manifests = MODULE_CATALOG.filter(({ section }) => section === id);
      for (const manifest of manifests) {
        const row = buildModuleRow(manifest, settings, rows);
        if (row instanceof Adw.ExpanderRow) row.expanded = manifests.length === 1;
        group.add(row);
      }
      page.add(group);
      window.add(page);
    }
    window.add(createAboutPage(this));
    addSidebar(window, rows, ABOUT_PAGE);
    return Promise.resolve();
  }
}

/** Builds the row of a module, with its options inside, and adds them to those of the search. */
function buildModuleRow(
  { settingsKey: key, title, subtitle, options }: ModuleManifest,
  settings: Gio.Settings,
  rows: SearchableRow[],
): Gtk.Widget {
  if (!options) {
    const row = buildOptionRow({ type: 'switch', key, title, subtitle }, settings);
    rows.push({ widget: row, title, subtitle });
    return row;
  }

  const expander = new Adw.ExpanderRow({ title, subtitle, show_enable_switch: true });
  // The switch has the name of the row, which would be made of the texts of all its options.
  expander.update_property([Gtk.AccessibleProperty.LABEL], [title]);
  settings.bind(key, expander, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);
  rows.push({ widget: expander, title, subtitle });
  const widgets = new Map<string, Gtk.Widget>();
  for (const option of options) {
    const widget = buildOptionRow(option, settings);
    expander.add_row(widget);
    if ('key' in option) widgets.set(option.key, widget);
    const row: SearchableRow = {
      widget,
      title: option.title,
      subtitle: option.subtitle,
      module: title,
    };
    if (option.type === 'slider' && option.visibleWhen)
      row.revealedBy = widgets.get(option.visibleWhen.setting)!;
    rows.push(row);
  }
  return expander;
}
