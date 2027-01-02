import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import { gettext as _, ngettext } from '~/shared/i18n.ts';

/** A row that the search finds. */
export type SearchableRow = {
  widget: Gtk.Widget;
  title: string;
  subtitle: string;
  /** The title of the module that this is an option of. */
  module?: string;
  /** The option that decides whether this one shows. */
  revealedBy?: Gtk.Widget;
  /** The switch that turns the option's module on or off. */
  enabledBy?: Gtk.Widget;
};

export function getPage({ widget }: SearchableRow): Adw.PreferencesPage {
  return widget.get_ancestor(Adw.PreferencesPage.$gtype) as Adw.PreferencesPage;
}

/** Without accents or capital letters. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Finds rows by the words in their texts, and lists them below the title of their page. */
export class SettingsSearch {
  readonly button = new Gtk.ToggleButton({
    icon_name: 'edit-find-symbolic',
    tooltip_text: _('Search'),
  });
  readonly entry = new Gtk.SearchEntry({ placeholder_text: _('Search Settings'), hexpand: true });
  readonly bar = new Gtk.SearchBar({ child: this.entry });
  readonly results = new Adw.Sidebar({
    placeholder: new Adw.StatusPage({
      icon_name: 'edit-find-symbolic',
      title: _('No Results Found'),
      description: _('Try a different search'),
      css_classes: ['compact'],
    }),
  });

  private _words: string[] = [];

  constructor(
    private readonly _rows: readonly SearchableRow[],
    open: (row: SearchableRow) => void,
  ) {
    const sections = new Map<Adw.PreferencesPage, Adw.SidebarSection>();
    for (const row of _rows) {
      const page = getPage(row);
      if (!sections.has(page)) {
        const section = new Adw.SidebarSection({ title: page.title });
        sections.set(page, section);
        this.results.append(section);
      }
      const { title, module = '' } = row;
      // A long title does not fit.
      const tooltip = GLib.markup_escape_text(title, -1);
      sections.get(page)!.append(new Adw.SidebarItem({ title, subtitle: module, tooltip }));
    }
    this.results.connect('activated', (_results, index) => open(_rows[index]!));

    const filter = Gtk.CustomFilter.new((item) =>
      this._matches(_rows[(item as Adw.SidebarItem).get_index()]!),
    );
    this.results.filter = filter;
    const search = (): void => {
      this._words = fold(this.entry.text).split(/\s+/).filter(Boolean);
      filter.changed(Gtk.FilterChange.DIFFERENT);
      // None of the new results is open yet.
      this.results.selected = Gtk.INVALID_LIST_POSITION;
    };
    this.entry.connect('search-changed', () => {
      search();
      if (this.isActive) this._announce();
    });
    this.entry.connect('activate', () => {
      // The entry waits a moment before it tells about a change.
      search();
      const first = _rows.findIndex((row) => this._matches(row));
      if (first < 0 || !this.isActive) return;

      this.results.selected = first;
      open(_rows[first]!);
    });

    this.bar.connect_entry(this.entry);
    this.button.bind_property(
      'active',
      this.bar,
      'search-mode-enabled',
      GObject.BindingFlags.BIDIRECTIONAL,
    );
  }

  get isActive(): boolean {
    return this._words.length > 0;
  }

  /** Tells screen readers what everyone else sees in the list. */
  private _announce(): void {
    const { length } = this._rows.filter((row) => this._matches(row));
    const message =
      length > 0
        ? ngettext('%d result', '%d results', length).replace('%d', String(length))
        : _('No Results Found');
    this.entry.announce(message, Gtk.AccessibleAnnouncementPriority.MEDIUM);
  }

  private _matches(row: SearchableRow): boolean {
    const { title, subtitle, module = '' } = row;
    const text = fold(`${title} ${subtitle} ${module} ${getPage(row).title}`);
    return this._words.every((word) => text.includes(word));
  }
}
