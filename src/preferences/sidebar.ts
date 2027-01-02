import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { getPage, SettingsSearch, type SearchableRow } from '~/preferences/settingsSearch.ts';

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
  sectionStarts: readonly string[],
  bottomPage?: Adw.PreferencesPage,
): void {
  const stack = window.visible_page!.get_ancestor(Adw.ViewStack.$gtype) as Adw.ViewStack;
  for (const name of sectionStarts)
    stack.get_page(stack.get_child_by_name(name)!).starts_section = true;

  const pages = new Adw.ViewSwitcherSidebar({ stack });
  const search = new SettingsSearch(rows, (row) => {
    window.visible_page = getPage(row);
    window.focus_visible = true;
    splitView.show_content = true;
    showRow(window, row);
  });
  const lists = new Gtk.Stack();
  lists.add_child(pages);
  lists.add_child(search.results);

  const header = new Adw.HeaderBar();
  header.pack_start(search.button);
  const sidebar = new Adw.ToolbarView({ content: lists });
  sidebar.add_top_bar(header);
  sidebar.add_top_bar(search.bar);
  search.bar.set_key_capture_widget(sidebar);
  const content = new Adw.ToolbarView();
  content.add_top_bar(new Adw.HeaderBar());

  const getTitle = (): string => stack.get_page(stack.visible_child!).title!;
  const splitView = new Adw.NavigationSplitView({
    min_sidebar_width: 220,
    max_sidebar_width: 280,
    sidebar: new Adw.NavigationPage({ title: window.title!, child: sidebar }),
    content: new Adw.NavigationPage({ title: getTitle(), child: content }),
  });

  let bottomSidebar: Adw.Sidebar | null = null;
  let bottomFooter: Gtk.Box | null = null;
  if (bottomPage) {
    window.add(bottomPage);
    const bottomStackPage = stack.get_page(bottomPage);
    const stackPages = stack.get_pages();
    pages.filter = Gtk.CustomFilter.new(
      (item) => stackPages.get_item((item as Adw.SidebarItem).get_index()) !== bottomStackPage,
    );

    const section = new Adw.SidebarSection();
    section.append(
      new Adw.SidebarItem({
        title: bottomPage.title,
        icon_name: bottomPage.icon_name,
      }),
    );
    bottomSidebar = new Adw.Sidebar({
      mode: Adw.SidebarMode.SIDEBAR,
      selected: Gtk.INVALID_LIST_POSITION,
    });
    bottomSidebar.append(section);
    bottomSidebar.connect('activated', () => {
      window.visible_page = bottomPage;
      splitView.show_content = true;
    });

    bottomFooter = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    bottomFooter.append(new Gtk.Separator({ orientation: Gtk.Orientation.HORIZONTAL }));
    bottomFooter.append(bottomSidebar);
    sidebar.add_bottom_bar(bottomFooter);
  }

  search.entry.connect('search-changed', () => {
    lists.visible_child = search.isActive ? search.results : pages;
    if (bottomFooter) bottomFooter.visible = !search.isActive;
  });

  const syncBottomSelection = (): void => {
    if (!bottomSidebar || !bottomPage) return;
    bottomSidebar.selected = stack.visible_child === bottomPage ? 0 : Gtk.INVALID_LIST_POSITION;
  };
  syncBottomSelection();

  pages.connect('activated', () => (splitView.show_content = true));
  stack.connect('notify::visible-child', () => {
    if (!stack.visible_child) return;
    splitView.content!.title = getTitle();
    splitView.show_content = true;
    syncBottomSelection();
  });

  addShortcut(window, '<Control>f', () => {
    if (window.visible_dialog) return false;

    splitView.show_content = false;
    search.button.active = true;
    search.entry.grab_focus();
    search.entry.select_region(0, -1);
    return true;
  });
  // It would close the window. In the entry, it already ends the search.
  addShortcut(search.results, 'Escape', () => {
    search.button.active = false;
    return true;
  });

  const breakpoint = new Adw.Breakpoint({ condition: Adw.BreakpointCondition.parse(NARROW) });
  breakpoint.add_setter(splitView, 'collapsed', true as never);
  for (const list of [pages, search.results])
    breakpoint.add_setter(list, 'mode', Adw.SidebarMode.PAGE as never);
  window.add_breakpoint(breakpoint);
  // AdwPreferencesWindow defaults to modal, which makes Mutter mark it as a modal dialog and
  // disable maximizing (including double-clicking the header bar).
  window.modal = false;
  window.resizable = true;
  window.set_size_request(360, 294);
  window.set_default_size(900, 680);

  // If something fails before this, the Shell can still show the error in its window.
  (stack.get_parent() as Adw.ToolbarView).set_content(null);
  content.content = stack;
  (window.content as Adw.ToastOverlay).child = splitView;
}

function addShortcut(widget: Gtk.Widget, accelerator: string, activate: () => boolean): void {
  const controller = new Gtk.ShortcutController();
  controller.add_shortcut(
    new Gtk.Shortcut({
      trigger: Gtk.ShortcutTrigger.parse_string(accelerator),
      action: Gtk.CallbackAction.new(activate),
    }),
  );
  widget.add_controller(controller);
}

/** Opens the module that the row is in, and moves the page and the focus to the row. */
function showRow(
  window: Adw.PreferencesWindow,
  { widget, revealedBy, enabledBy }: SearchableRow,
): void {
  const expander = widget.get_ancestor(Adw.ExpanderRow.$gtype) as Adw.ExpanderRow | null;
  if (expander) expander.expanded = true;

  const revealer = widget.get_ancestor(Gtk.Revealer.$gtype) as Gtk.Revealer | null;
  let isOpen = false;
  window.add_tick_callback(() => {
    // The page only has its new size a frame after the module opens.
    if (!isOpen) {
      isOpen = !revealer || revealer.child_revealed === revealer.reveal_child;
      return GLib.SOURCE_CONTINUE;
    }

    // The options of a module that is off stay out of sight or insensitive.
    const target = [widget, revealedBy, enabledBy, expander].find(
      (row) => row?.get_mapped() && row.is_sensitive(),
    );
    if (!target) return GLib.SOURCE_REMOVE;

    target.grab_focus();
    // The page follows the focus by itself, but not to a row that already had it. An open module
    // can be taller than the page, so go to the row with its title, which has the focus.
    const place = target === expander ? window.focus_widget! : target;
    (target.get_ancestor(Gtk.Viewport.$gtype) as Gtk.Viewport).scroll_to(place, null);
    return GLib.SOURCE_REMOVE;
  });
}
