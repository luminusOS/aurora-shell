import Clutter from 'gi://Clutter';
import type Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import { DashItemContainer } from 'resource:///org/gnome/shell/ui/dash.js';
import { BaseIcon } from 'resource:///org/gnome/shell/ui/iconGrid.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { gettext as _ } from '~/shared/i18n.ts';

/** A dock item other than an app: a button with a label and a context menu. */
export class FixedIcon extends DashItemContainer {
  static {
    GObject.registerClass(this);
  }

  readonly icon: BaseIcon;
  protected readonly _menu: PopupMenu.PopupMenu;
  protected readonly _openItem: PopupMenu.PopupMenuItem;
  private _gicon: Gio.Icon;

  constructor(name: string, gicon: Gio.Icon, open: () => void) {
    super();

    this._gicon = gicon;
    this.icon = new BaseIcon(name, {
      setSizeManually: true,
      showLabel: false,
      createIcon: (size: number) =>
        new St.Icon({
          gicon: this._gicon,
          icon_size: size,
          style_class: 'show-apps-icon',
          track_hover: true,
        }),
    });
    this.icon.y_align = Clutter.ActorAlign.CENTER;

    const button = new St.Button({
      style_class: 'show-apps',
      track_hover: true,
      can_focus: true,
      child: this.icon,
    });
    button._delegate = this;
    button.connect('clicked', open);
    this.setChild(button);
    this.setLabelText(name);

    this._menu = new PopupMenu.PopupMenu(button, 0.5, St.Side.TOP);
    this._menu.actor.add_style_class_name('app-menu');
    this._menu.actor.hide();
    Main.uiGroup.add_child(this._menu.actor);
    new PopupMenu.PopupMenuManager(button).addMenu(this._menu);
    this._openItem = this._menu.addAction(_('Open'), open);

    const menuGesture = new Clutter.ClickGesture({
      recognize_on_press: true,
      required_button: Clutter.BUTTON_SECONDARY,
    });
    menuGesture.connect('recognize', () => this._menu.toggle());
    button.add_action(menuGesture);
    button.connect('popup-menu', () => this._menu.open());
  }

  get menuIsOpen(): boolean {
    return this._menu.isOpen;
  }

  override destroy(): void {
    this._menu.destroy();
    super.destroy();
  }

  protected _setGicon(gicon: Gio.Icon): void {
    this._gicon = gicon;
    this.icon.icon?.set_gicon(gicon);
  }
}
