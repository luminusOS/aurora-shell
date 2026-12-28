import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

export type TrayMenuEntry =
  | 'separator'
  | { label: string; enabled: boolean; activate: () => void }
  | { label: string; enabled: boolean; children: TrayMenuEntry[] };

export class TrayMenu extends PopupMenu.PopupMenu {
  constructor(source: St.Widget) {
    super(source, 0.5, St.Side.TOP);
    this.actor.add_style_class_name('aurora-tray-menu');
    this.actor.hide();
    Main.uiGroup.add_child(this.actor);
    new PopupMenu.PopupMenuManager(source).addMenu(this);
  }

  setEntries(entries: TrayMenuEntry[]): void {
    this.removeAll();
    addEntries(this, entries);
  }

  /** The Shell would open it from here on some keys, still with the entries of the last time. */
  override _onKeyPress(): boolean {
    return Clutter.EVENT_PROPAGATE;
  }
}

function addEntries(
  menu: PopupMenu.PopupMenu | PopupMenu.PopupSubMenu,
  entries: TrayMenuEntry[],
): void {
  for (const entry of entries) {
    if (entry === 'separator') {
      menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    } else if ('children' in entry) {
      const item = new PopupMenu.PopupSubMenuMenuItem(entry.label);
      item.setSensitive(entry.enabled);
      addEntries(item.menu, entry.children);
      menu.addMenuItem(item);
    } else {
      menu.addAction(entry.label, entry.activate).setSensitive(entry.enabled);
    }
  }
}
