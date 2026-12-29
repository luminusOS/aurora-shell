import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {
  buildCodeCard,
  buildImageCard,
  buildLinkCard,
  buildTextCard,
} from '~/clipboard/clipboardCardBuilders.ts';
import { isClipboardCode, parseClipboardUrl } from '~/clipboard/clipboardCardState.ts';
import { thumbnailPathFor } from '~/clipboard/clipboardImages.ts';
import type { ClipboardEntry } from '~/clipboard/clipboardLog.ts';
import { gettext as _ } from '~/shared/i18n.ts';

const MAX_NAME_LENGTH = 200;

export interface EntryActions {
  activate(entry: ClipboardEntry): void;
  togglePin(entry: ClipboardEntry): void;
  remove(entry: ClipboardEntry): void;
  /** Runs an action once the current event is over. */
  runLater(action: () => void): void;
}

/** The card of an entry, with buttons that appear while it is selected. */
export class ClipboardItem extends St.Button {
  static {
    GObject.registerClass(this);
  }

  private readonly _buttons = new St.BoxLayout({
    style_class: 'aurora-clipboard-item-actions',
    x_align: Clutter.ActorAlign.END,
    y_align: Clutter.ActorAlign.START,
    x_expand: true,
    y_expand: true,
  });
  private readonly _pinButton: St.Button;
  private readonly _removeButton: St.Button;
  private readonly _menuButton: St.Button;
  private _menu: PopupMenu.PopupMenu | null = null;

  constructor(
    readonly entry: ClipboardEntry,
    private readonly _actions: EntryActions,
  ) {
    super({
      style_class: 'aurora-clipboard-item',
      accessible_name: getName(entry),
      can_focus: true,
      x_expand: true,
      // Otherwise the content, which expands inside of the card, would stretch it.
      y_expand: false,
    });

    const pinLabel = entry.pinned ? _('Unpin') : _('Pin');
    this._pinButton = this._addButton('view-pin-symbolic', pinLabel, () =>
      _actions.togglePin(entry),
    );
    this._pinButton.checked = entry.pinned;
    this._removeButton = this._addButton('user-trash-symbolic', _('Delete'), () =>
      _actions.remove(entry),
    );
    this._menuButton = this._addButton('view-more-symbolic', _('More Options'), () =>
      this._toggleMenu(),
    );
    this.setSelected(false);

    const card = this._buildCard();
    card.add_child(this._buttons);
    this.set_child(card);
    // The buttons cover the end of the text, which may not be in the language of the Shell.
    const { LTR, RTL } = Clutter.TextDirection;
    const isRightToLeft = Pango.find_base_dir(getName(entry), -1) === Pango.Direction.RTL;
    card.text_direction = isRightToLeft ? RTL : LTR;

    this.connect('clicked', () => _actions.activate(entry));
    const keys = new Clutter.KeyController();
    keys.connect('key-press', () => this._onKeyPress(keys));
    this.add_action(keys);
  }

  setSelected(selected: boolean): void {
    if (selected) this.add_style_pseudo_class('selected');
    else this.remove_style_pseudo_class('selected');

    this._buttons.visible = selected || this.entry.pinned;
    this._pinButton.reactive = selected;
    this._removeButton.visible = selected;
    this._menuButton.visible = selected;
  }

  private _addButton(iconName: string, label: string, action: () => void): St.Button {
    const button = new St.Button({
      style_class: 'aurora-clipboard-item-action',
      accessible_name: label,
      child: new St.Icon({ icon_name: iconName, icon_size: 14 }),
    });
    button.connect('clicked', action);
    this._buttons.add_child(button);
    return button;
  }

  private _buildCard(): St.Widget {
    if (this.entry.kind === 'image') {
      this.add_style_class_name('aurora-clipboard-item--image');
      const thumbnail = Gio.File.new_for_path(thumbnailPathFor(this.entry.filePath));
      const exists = thumbnail.query_exists(null);
      if (exists) this.style = `background-image: url("${thumbnail.get_uri()}");`;
      return buildImageCard(!exists);
    }

    const url = parseClipboardUrl(this.entry.text);
    if (url) return buildLinkCard(url, this.entry.preview);

    return isClipboardCode(this.entry.text)
      ? buildCodeCard(this.entry.text)
      : buildTextCard(this.entry.text);
  }

  private _onKeyPress(keys: Clutter.KeyController): boolean {
    const [, key] = keys.get_key();
    switch (key) {
      case Clutter.KEY_Delete:
        this._actions.remove(this.entry);
        return Clutter.EVENT_STOP;
      case Clutter.KEY_p:
      case Clutter.KEY_P:
        this._actions.togglePin(this.entry);
        return Clutter.EVENT_STOP;
      default:
        return Clutter.EVENT_PROPAGATE;
    }
  }

  private _toggleMenu(): void {
    this._menu ||= this._createMenu();
    this._menu.toggle();
  }

  private _createMenu(): PopupMenu.PopupMenu {
    const menu = new PopupMenu.PopupMenu(this._menuButton, 0.5, St.Side.TOP);
    menu.actor.add_style_class_name('aurora-clipboard-item-menu');
    // These actions destroy the menu, but the Shell still uses the chosen item after its signal.
    const addAction = (label: string, action: () => void) =>
      menu.addAction(label, () => this._actions.runLater(action));
    addAction(_('Copy'), () => this._actions.activate(this.entry));
    addAction(this.entry.pinned ? _('Unpin') : _('Pin'), () => this._actions.togglePin(this.entry));
    addAction(_('Delete'), () => this._actions.remove(this.entry));

    menu.actor.hide();
    Main.uiGroup.add_child(menu.actor);
    new PopupMenu.PopupMenuManager(this).addMenu(menu);
    // Closing the menu may select the card below it, and then this one hides all of its buttons.
    this._buttons.connect('destroy', () => menu.destroy());
    return menu;
  }
}

function getName(entry: ClipboardEntry): string {
  if (entry.kind === 'image') return _('Image');

  const text = entry.preview?.title || entry.text.trim();
  return text.slice(0, MAX_NAME_LENGTH);
}
