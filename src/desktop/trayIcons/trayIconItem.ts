import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { isIOError } from '~/core/ioErrors.ts';
import { logger } from '~/core/logger.ts';
import { TrayImage } from '~/desktop/trayIcons/trayImage.ts';
import { TrayMenu, type TrayMenuEntry } from '~/desktop/trayIcons/trayMenu.ts';
import { getStageRectangle } from '~/shared/geometry.ts';

const { AnimationMode } = Clutter;

/** What the tray needs to know about an icon, wherever it comes from. */
export interface TrayItem {
  readonly id: string;
  /** Without one, the tray shows a generic icon. */
  readonly icon: Gio.Icon | null;
  readonly tooltip: string;
  readonly needsAttention: boolean;
  activate(x: number, y: number): void;
  secondaryActivate?(x: number, y: number): void;
  /** Resolves to no entries when the application opens a menu of its own at that point. */
  getMenu(x: number, y: number, cancellable: Gio.Cancellable): Promise<TrayMenuEntry[]>;
}

export class TrayIconItem extends St.Button {
  static {
    GObject.registerClass(this);
  }

  readonly image = new TrayImage();
  private readonly _badge = new St.Widget({
    style_class: 'aurora-tray-attention-badge',
    x_expand: true,
    y_expand: true,
    x_align: Clutter.ActorAlign.END,
    y_align: Clutter.ActorAlign.START,
    scale_x: 0,
    scale_y: 0,
  });
  private _needsAttention = false;
  private _menu: TrayMenu | null = null;
  private _menuRequest = new Gio.Cancellable();

  constructor(private _item: TrayItem) {
    super({
      style_class: 'aurora-tray-icon-item',
      button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.MIDDLE | St.ButtonMask.SECONDARY,
      can_focus: true,
    });
    this.set_pivot_point(0.5, 0.5);
    this._badge.set_pivot_point(0.5, 0.5);

    const box = new St.Widget({ layout_manager: new Clutter.BinLayout() });
    box.add_child(this.image);
    box.add_child(this._badge);
    this.set_child(box);

    this.connect('clicked', (_button, clickedButton) => this._onClicked(clickedButton));
    this.connect('popup-menu', () => this._openMenu());
    box.connect('destroy', () => {
      this._menuRequest.cancel();
      if (this._menu) this._menu.destroy();
    });
  }

  get needsAttention(): boolean {
    return this._needsAttention;
  }

  update(item: TrayItem): void {
    this._item = item;
    this.image.setSource(item.icon);
    this.accessible_name = item.tooltip;

    if (item.needsAttention === this._needsAttention) return;

    this._needsAttention = item.needsAttention;
    if (item.needsAttention) {
      this._badge.ease({
        scale_x: 1,
        scale_y: 1,
        duration: 450,
        mode: AnimationMode.EASE_OUT_BACK,
      });
      this._bounce();
    } else {
      this._badge.ease({ scale_x: 0, scale_y: 0, duration: 300, mode: AnimationMode.EASE_IN_QUAD });
    }
  }

  appear(): void {
    this.set_scale(0.5, 0.5);
    this.ease({ scale_x: 1, scale_y: 1, duration: 500, mode: AnimationMode.EASE_OUT_BACK });
  }

  /** Destroys itself in the end. Its menu, which may have asked for this, lasts as long. */
  leave(): void {
    this.reactive = false;
    this._menuRequest.cancel();
    if (this._menu) this._menu.close();
    this.ease({
      scale_x: 0.5,
      scale_y: 0.5,
      opacity: 0,
      duration: 400,
      mode: AnimationMode.EASE_IN_QUAD,
      onComplete: () => this.destroy(),
    });
  }

  private _bounce(): void {
    this.remove_transition('bounce');
    const bounce = new Clutter.KeyframeTransition({
      property_name: 'translation-y',
      duration: 1400,
    });
    bounce.set_from(0);
    bounce.set_to(0);
    bounce.set_key_frames([0.13, 0.25, 0.4, 0.52, 0.65, 0.78]);
    bounce.set_values([-6, 0, -4, 0, -2, 0]);
    this.add_transition('bounce', bounce);
  }

  private _getCenter(): [x: number, y: number] {
    const { x, y, width, height } = getStageRectangle(this);
    return [Math.round(x + width / 2), Math.round(y + height / 2)];
  }

  private _onClicked(button: number): void {
    if (button === Clutter.BUTTON_SECONDARY) this._openMenu();
    else if (button === Clutter.BUTTON_PRIMARY) this._item.activate(...this._getCenter());
    else if (this._item.secondaryActivate) this._item.secondaryActivate(...this._getCenter());
  }

  private async _openMenu(): Promise<void> {
    // By the time the application answers, this is no longer the current event.
    const triggerEvent = Clutter.get_current_event();
    this._menuRequest.cancel();
    this._menuRequest = new Gio.Cancellable();
    try {
      const entries = await this._item.getMenu(...this._getCenter(), this._menuRequest);
      this._menu ||= new TrayMenu(this);
      this._menu.setEntries(entries);
      this._menu.open({ triggerEvent });
    } catch (e) {
      if (isIOError(e, Gio.IOErrorEnum.CANCELLED)) return;

      logger.warn(`No menu from ${this._item.id}: ${e}`, { prefix: 'AuroraTray' });
    }
  }
}
