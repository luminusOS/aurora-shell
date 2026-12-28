import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import { ensureActorVisibleInScrollView } from 'resource:///org/gnome/shell/misc/animationUtils.js';

import { ClipboardItem, type EntryActions } from '~/clipboard/clipboardItem.ts';
import type { ClipboardEntry } from '~/clipboard/clipboardLog.ts';
import { gettext as _ } from '~/shared/i18n.ts';

/** The cards of the entries. When one of them has the key focus, it is the selected one. */
export class ClipboardList extends St.ScrollView {
  static {
    GObject.registerClass(this);
  }

  selected: ClipboardItem | null = null;
  private _items: ClipboardItem[] = [];
  private readonly _box = new St.BoxLayout({
    style_class: 'aurora-clipboard-list',
    orientation: Clutter.Orientation.VERTICAL,
  });

  constructor(private readonly _actions: EntryActions) {
    super({ x_expand: true, y_expand: true });
    this.set_child(this._box);
  }

  /** Replaces the cards. The selection stays on its entry or, without that one, in its place. */
  setEntries(entries: ClipboardEntry[], searching: boolean): void {
    let index = 0;
    if (this.selected) {
      index = entries.indexOf(this.selected.entry);
      if (index < 0) index = Math.min(this._items.indexOf(this.selected), entries.length - 1);
    }

    this._box.destroy_all_children();
    // An open menu closed with its card, which may have selected another one that is now gone too.
    this.selected = null;
    this._items = entries.map((entry) => this._createItem(entry));
    for (const item of this._items) this._box.add_child(item);

    const selected = this._items[index];
    if (selected) this.select(selected);
    else this._box.add_child(createEmptyState(searching));
  }

  select(item: ClipboardItem): void {
    if (item === this.selected) return;

    this.selected?.setSelected(false);
    this.selected = item;
    item.setSelected(true);

    const focus = global.stage.get_key_focus();
    if (focus && this.contains(focus)) item.grab_key_focus();
  }

  moveSelection(step: number): void {
    const index = this._items.findIndex((item) => item === this.selected);
    const item = this._items[index + step];
    if (item) this._reveal(item);
  }

  /** Returns whether there is a card to take the key focus. */
  focusSelected(): boolean {
    if (!this.selected) return false;

    this.selected.grab_key_focus();
    this._reveal(this.selected);
    return true;
  }

  private _reveal(item: ClipboardItem): void {
    this.select(item);
    ensureActorVisibleInScrollView(this, item);
  }

  private _createItem(entry: ClipboardEntry): ClipboardItem {
    const item = new ClipboardItem(entry, this._actions);
    item.connect('notify::hover', () => {
      if (item.hover) this.select(item);
    });
    item.connect('key-focus-in', () => {
      // Scrolling to a card selected by the pointer would put another one below it.
      if (item !== this.selected) this._reveal(item);
    });
    return item;
  }
}

function createEmptyState(searching: boolean): St.Widget {
  const box = new St.BoxLayout({
    style_class: 'aurora-clipboard-empty',
    orientation: Clutter.Orientation.VERTICAL,
    x_align: Clutter.ActorAlign.CENTER,
    y_align: Clutter.ActorAlign.CENTER,
    x_expand: true,
    y_expand: true,
  });
  box.add_child(
    new St.Icon({
      icon_name: 'edit-paste-symbolic',
      icon_size: 32,
      style_class: 'aurora-clipboard-empty-icon',
    }),
  );
  box.add_child(
    new St.Label({
      style_class: 'aurora-clipboard-empty-title',
      text: searching ? _('No Results') : _('Clipboard history is empty'),
      x_align: Clutter.ActorAlign.CENTER,
    }),
  );

  const hint = new St.Label({
    style_class: 'aurora-clipboard-empty-hint',
    text: searching
      ? _('Try a different search.')
      : _('Copy text, links, code, or images to see them here.'),
    x_align: Clutter.ActorAlign.CENTER,
  });
  hint.clutter_text.line_wrap = true;
  box.add_child(hint);
  return box;
}
