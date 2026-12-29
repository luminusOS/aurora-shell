import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { getPage, SettingsSearch, type SearchableRow } from '~/preferences/settingsSearch.ts';
import { gettext as _ } from '~/shared/i18n.ts';

/** With less than this, the sidebar and the page take turns. */
const NARROW = 'max-width: 640sp';

/**
 * Puts the pages of the window in a sidebar with a search, instead of the tabs that it comes with.
 *
 * The window keeps its stack of pages, where the Shell shows errors, and the place of its toasts.
 */
export function addSidebar(
  window: Adw.PreferencesWindow,
  rows: readonly SearchableRow[],
  lastSection: string,
): void {
  const stack = window.visible_page!.get_ancestor(Adw.ViewStack.$gtype) as Adw.ViewStack;
  (stack.get_parent() as Adw.ToolbarView).set_content(null);
  stack.get_page(stack.get_child_by_name(lastSection)!).starts_section = true;

  const pages = new Adw.ViewSwitcherSidebar({ stack });
  const search = new SettingsSearch(rows, (row) => {
    window.visible_page = getPage(row);
    window.focus_visible = true;
    splitView.show_content = true;
    showRow(row.widget);
  });
  const lists = new Gtk.Stack();
  lists.add_child(pages);
  lists.add_child(search.results);
  search.entry.connect('search-changed', () => {
    lists.visible_child = search.isActive ? search.results : pages;
  });

  const header = new Adw.HeaderBar();
  header.pack_start(search.button);
  const sidebar = new Adw.ToolbarView({ content: lists });
  sidebar.add_top_bar(header);
  sidebar.add_top_bar(search.bar);
  search.bar.set_key_capture_widget(sidebar);
  const content = new Adw.ToolbarView({ content: stack });
  content.add_top_bar(new Adw.HeaderBar());

  const getTitle = (): string => stack.get_page(stack.visible_child!).title!;
  const splitView = new Adw.NavigationSplitView({
    min_sidebar_width: 260,
    sidebar: new Adw.NavigationPage({ title: window.title!, child: sidebar }),
    content: new Adw.NavigationPage({ title: getTitle(), child: content }),
  });
  pages.connect('activated', () => (splitView.show_content = true));
  stack.connect('notify::visible-child', () => {
    if (!stack.visible_child) return;
    splitView.content!.title = getTitle();
    splitView.show_content = true;
  });

  const shortcuts = new Gtk.ShortcutController();
  shortcuts.add_shortcut(
    new Gtk.Shortcut({
      trigger: Gtk.ShortcutTrigger.parse_string('<Control>f'),
      action: Gtk.CallbackAction.new(() => {
        if (window.visible_dialog) return false;
        splitView.show_content = false;
        search.button.active = true;
        search.entry.grab_focus();
        return true;
      }),
    }),
  );
  window.add_controller(shortcuts);

  const breakpoint = new Adw.Breakpoint({ condition: Adw.BreakpointCondition.parse(NARROW) });
  breakpoint.add_setter(splitView, 'collapsed', true as never);
  for (const list of [pages, search.results])
    breakpoint.add_setter(list, 'mode', Adw.SidebarMode.PAGE as never);
  window.add_breakpoint(breakpoint);
  window.set_size_request(360, 294);
  window.set_default_size(920, 680);
  (window.content as Adw.ToastOverlay).child = splitView;
}

/** Opens the module that the row is in, and moves the page and the focus to the row. */
function showRow(row: Gtk.Widget): void {
  const expander = row.get_ancestor(Adw.ExpanderRow.$gtype) as Adw.ExpanderRow | null;
  if (expander) expander.expanded = true;

  const revealer = row.get_ancestor(Gtk.Revealer.$gtype) as Gtk.Revealer | null;
  let isOpen = false;
  (expander || row).add_tick_callback(() => {
    // The page only has its new size a frame after the module opens.
    if (!isOpen) {
      isOpen = !revealer || revealer.child_revealed === revealer.reveal_child;
      return GLib.SOURCE_CONTINUE;
    }

    // The options of a module that is off stay out of sight.
    const target = row.get_mapped() || !expander ? row : expander;
    target.grab_focus();
    // The page follows the focus by itself, but not to a row that already had it.
    (target.get_ancestor(Gtk.Viewport.$gtype) as Gtk.Viewport).scroll_to(target, null);
    return GLib.SOURCE_REMOVE;
  });
}
