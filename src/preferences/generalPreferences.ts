import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { getSections, MODULE_CATALOG, type ModuleManifest } from '~/moduleCatalog.ts';
import { buildOptionRow } from '~/preferences/optionRows.ts';
import { gettext as _ } from '~/shared/i18n.ts';

const WEBSITE_URL = 'https://github.com/luminusOS/aurora-shell';

export default class AuroraShellPreferences extends ExtensionPreferences {
  override fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
    const settings = this.getSettings();
    const iconTheme = Gtk.IconTheme.get_for_display(window.get_display());
    iconTheme.add_search_path(`${this.path}/icons`);

    const page = new Adw.PreferencesPage({
      title: _('General'),
      icon_name: 'dialog-information-symbolic',
    });
    page.add(this._buildLogoGroup());
    for (const { id, title } of getSections()) {
      const group = new Adw.PreferencesGroup({ title });
      for (const manifest of MODULE_CATALOG)
        if (manifest.section === id) group.add(buildModuleRow(manifest, settings));
      page.add(group);
    }
    window.add(page);
    return Promise.resolve();
  }

  private _buildLogoGroup(): Adw.PreferencesGroup {
    const logo = new Gtk.Picture({
      file: Gio.File.new_for_path(`${this.path}/media/aurora-shell-logo.svg`),
      alternative_text: _('Aurora Shell logo'),
      halign: Gtk.Align.CENTER,
      width_request: 96,
      height_request: 96,
    });

    const label = new Gtk.Box({ spacing: 6 });
    label.append(new Gtk.Image({ icon_name: 'insert-link-symbolic' }));
    label.append(new Gtk.Label({ label: _('Access website') }));
    const uri = this.metadata['url'] || WEBSITE_URL;
    const button = new Gtk.LinkButton({
      uri,
      child: label,
      tooltip_text: uri,
      halign: Gtk.Align.CENTER,
    });

    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 10,
      margin_top: 18,
      margin_bottom: 10,
    });
    box.append(logo);
    box.append(button);
    const group = new Adw.PreferencesGroup();
    group.add(box);
    return group;
  }
}

function buildModuleRow(manifest: ModuleManifest, settings: Gio.Settings): Adw.PreferencesRow {
  const { settingsKey, title, subtitle, options } = manifest;
  if (!options)
    return buildOptionRow(
      { type: 'switch', key: settingsKey, title, subtitle },
      settings,
    ) as Adw.SwitchRow;

  const expander = new Adw.ExpanderRow({ title, subtitle, show_enable_switch: true });
  settings.bind(settingsKey, expander, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);
  for (const option of options) expander.add_row(buildOptionRow(option, settings));
  return expander;
}
