import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {
  getSections,
  MODULE_CATALOG,
  type ModuleManifest,
  type ModuleSection,
} from '~/moduleCatalog.ts';
import { ABOUT_PAGE, createAboutPage } from '~/preferences/aboutPage.ts';
import {
  createIllustrationContext,
  type IllustrationContext,
} from '~/preferences/illustrations.ts';
import { buildOptionRow } from '~/preferences/optionRows.ts';
import type { SearchableRow } from '~/preferences/settingsSearch.ts';
import { addSidebar } from '~/preferences/sidebar.ts';

export default class AuroraShellPreferences extends ExtensionPreferences {
  /** Development preferences override this to pin a page at the bottom of the sidebar. */
  protected createBottomPage(_window: Adw.PreferencesWindow): Adw.PreferencesPage | null {
    return null;
  }

  override fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
    const iconTheme = Gtk.IconTheme.get_for_display(window.get_display());
    iconTheme.add_search_path(`${this.path}/icons`);

    const illustrations = createIllustrationContext(window, this.path);
    const settings = this.getSettings();
    const rows: SearchableRow[] = [];
    const sections = getSections();

    for (const section of sections) {
      const page = buildSectionPage(section, settings, rows, illustrations);
      window.add(page);
    }

    window.add(createAboutPage(this));
    const sectionStarts = [
      ...sections.filter((section) => section.startsSection).map((section) => section.id),
      ABOUT_PAGE,
    ];
    const bottomPage = this.createBottomPage(window);
    addSidebar(window, rows, sectionStarts, bottomPage || undefined);
    return Promise.resolve();
  }
}

function buildSectionPage(
  section: ModuleSection,
  settings: Gio.Settings,
  rows: SearchableRow[],
  illustrations: IllustrationContext,
): Adw.PreferencesPage {
  const page = new Adw.PreferencesPage({
    name: section.id,
    title: section.title,
    icon_name: section.iconName,
  });
  const manifests = MODULE_CATALOG.filter((manifest) => manifest.section === section.id);

  if (section.groups && section.groups.length > 0) {
    const assigned = new Set<string>();
    for (const groupMeta of section.groups) {
      const groupManifests = manifests.filter((manifest) => manifest.group === groupMeta.id);
      if (groupManifests.length === 0) continue;

      for (const manifest of groupManifests) assigned.add(manifest.key);
      if (groupManifests.length === 1 && groupManifests[0]!.layout === 'sections') {
        addSectionedModule(
          page,
          groupManifests[0]!,
          settings,
          rows,
          illustrations,
          groupMeta.title,
        );
        continue;
      }

      const group = new Adw.PreferencesGroup({
        title: groupMeta.title,
        description: groupMeta.description || '',
      });
      for (const manifest of groupManifests)
        group.add(buildModuleRow(manifest, settings, rows, illustrations));
      page.add(group);
    }

    const remaining = manifests.filter((manifest) => !assigned.has(manifest.key));
    if (remaining.length > 0) {
      const fallbackGroup = new Adw.PreferencesGroup();
      for (const manifest of remaining)
        fallbackGroup.add(buildModuleRow(manifest, settings, rows, illustrations));
      page.add(fallbackGroup);
    }
    return page;
  }

  if (manifests.length === 1 && manifests[0]!.layout === 'sections') {
    addSectionedModule(page, manifests[0]!, settings, rows, illustrations);
    return page;
  }

  const group = new Adw.PreferencesGroup();
  for (const manifest of manifests) {
    const row = buildModuleRow(manifest, settings, rows, illustrations);
    if (row instanceof Adw.ExpanderRow) row.expanded = manifests.length === 1;
    group.add(row);
  }
  page.add(group);
  return page;
}

/** Lays out a rich module across separate titled groups instead of one collapsed expander. */
function addSectionedModule(
  page: Adw.PreferencesPage,
  manifest: ModuleManifest,
  settings: Gio.Settings,
  rows: SearchableRow[],
  illustrations: IllustrationContext,
  heading?: string,
): void {
  const { settingsKey: key, title, subtitle, options = [], optionGroups = [] } = manifest;
  const masterGroup = new Adw.PreferencesGroup({ title: heading || '' });

  const enableRow = buildOptionRow({ type: 'switch', key, title, subtitle }, settings);
  masterGroup.add(enableRow);
  rows.push({ widget: enableRow, title, subtitle });

  const widgets = new Map<string, Gtk.Widget>();
  const registerOption = (
    option: (typeof options)[number],
    targetGroup: Adw.PreferencesGroup,
    bindRowSensitivity: boolean,
  ): void => {
    const widget = buildOptionRow(option, settings, illustrations);
    if (bindRowSensitivity) settings.bind(key, widget, 'sensitive', Gio.SettingsBindFlags.GET);
    targetGroup.add(widget);
    if ('key' in option) widgets.set(option.key, widget);

    const searchable: SearchableRow = {
      widget,
      title: option.title,
      subtitle: option.subtitle,
      module: title,
      enabledBy: enableRow,
    };
    if (option.type === 'slider' && option.visibleWhen)
      searchable.revealedBy = widgets.get(option.visibleWhen.setting)!;
    rows.push(searchable);
  };

  for (const option of options) {
    if (!option.group) registerOption(option, masterGroup, true);
  }
  page.add(masterGroup);

  for (const groupMeta of optionGroups) {
    const groupOptions = options.filter((option) => option.group === groupMeta.id);
    if (groupOptions.length === 0) continue;

    const group = new Adw.PreferencesGroup({
      title: groupMeta.title,
      description: groupMeta.description || '',
    });
    settings.bind(key, group, 'sensitive', Gio.SettingsBindFlags.GET);
    for (const option of groupOptions) registerOption(option, group, false);
    page.add(group);
  }
}

/** Builds the row of a module, with its options inside, and adds them to those of the search. */
function buildModuleRow(
  { settingsKey: key, title, subtitle, options }: ModuleManifest,
  settings: Gio.Settings,
  rows: SearchableRow[],
  illustrations: IllustrationContext,
): Gtk.Widget {
  if (!options) {
    const row = buildOptionRow({ type: 'switch', key, title, subtitle }, settings, illustrations);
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
    const widget = buildOptionRow(option, settings, illustrations);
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
