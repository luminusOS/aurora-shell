import Clutter from 'gi://Clutter';
import type Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import type { DashIcon } from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedTimeout } from '~/core/mainLoop.ts';
import { gettext as _ } from '~/shared/i18n.ts';

import type { DashAppItem, DashApplicationController } from './dashApplications.ts';

const SHOW_DELAY = 300;
const HIDE_DELAY = 150;
const MAX_PREVIEW_WIDTH = 240;
const MAX_PREVIEW_HEIGHT = 150;
const MAX_WORK_AREA_FRACTION = 0.8;
const CLOSE_BUTTON_OFFSET = 8;
const OPEN_ITEM_STYLE_CLASS = 'aurora-window-preview-open';

type DashWindowPreviewOptions = {
  monitorIndex: number;
  vertical: boolean;
};

/** Shows live previews of an app's windows while the pointer rests on its dock icon. */
export class DashWindowPreviewController {
  private readonly _showTimeout;
  private readonly _hideTimeout;
  /** The item whose previews are open or about to open. */
  private _item: DashAppItem | null = null;
  private _popup: PopupMenu.PopupMenu | null = null;

  constructor(
    scope: LifecycleScope,
    private readonly _applications: DashApplicationController,
    private readonly _options: DashWindowPreviewOptions,
  ) {
    this._showTimeout = createManagedTimeout(scope);
    this._hideTimeout = createManagedTimeout(scope);
    scope.onDispose(() => this.close());
  }

  get isOpen(): boolean {
    return this._popup !== null;
  }

  /** Gives the item previews, which replace its tooltip for as long as its app has windows. */
  attach(item: DashAppItem): void {
    const icon = item.child;
    const shouldShowTooltip = icon.shouldShowTooltip.bind(icon);
    icon.shouldShowTooltip = () => shouldShowTooltip() && !this._hasWindows(icon);

    icon.connect('notify::hover', () => this._onIconHover(item));
    icon.connect('clicked', () => this.close());
    icon.connect('menu-state-changed', (_icon, isOpen) => {
      if (isOpen) this.close();
    });
    item.connect('destroy', () => {
      if (item === this._item) this.close();
    });
  }

  close(): void {
    this._showTimeout.clear();
    this._hideTimeout.clear();

    const item = this._item;
    const popup = this._popup;
    this._item = null;
    this._popup = null;
    item?.remove_style_class_name(OPEN_ITEM_STYLE_CLASS);
    popup?.destroy();
  }

  private _hasWindows(icon: DashIcon): boolean {
    return this._applications.getWindows(icon.app).length > 0;
  }

  private _onIconHover(item: DashAppItem): void {
    const icon = item.child;
    if (this._popup && item === this._item) {
      this._syncHideTimeout();
      return;
    }
    if (!icon.hover) {
      if (item === this._item) this.close();
      return;
    }
    if (!this._hasWindows(icon)) return;

    // Moving along the dock swaps the open previews without waiting again.
    const delay = this._popup ? 0 : SHOW_DELAY;
    this.close();
    this._item = item;
    this._showTimeout.schedule(delay, () => this._open(item));
  }

  /** Leaves the pointer time to cross the gap between the icon and the popup. */
  private _syncHideTimeout(): void {
    if (this._item?.child.hover || this._popup?.actor.hover) this._hideTimeout.clear();
    else this._hideTimeout.schedule(HIDE_DELAY, () => this.close());
  }

  private _open(item: DashAppItem): void {
    const icon = item.child;
    const popup = new PopupMenu.PopupMenu(icon, 0.5, icon._popupMenuSide);
    popup.actor.add_style_class_name('aurora-window-preview-popup');
    popup.actor.track_hover = true;
    popup.actor.connect('notify::hover', () => this._syncHideTimeout());
    popup.actor.add_action(this._createEscapeController());
    popup.actor.hide();
    Main.uiGroup.add_child(popup.actor);
    popup.connect('open-state-changed', (_popup, isOpen) => {
      if (!isOpen) this.close();
    });

    this._popup = popup;
    item.add_style_class_name(OPEN_ITEM_STYLE_CLASS);
    icon.app.connectObject(
      'windows-changed',
      () => this._showWindows(popup, icon.app),
      popup.actor,
    );
    this._showWindows(popup, icon.app);
    if (popup.isOpen) popup.actor.grab_key_focus();
  }

  /** Only menus owned by a PopupMenuManager get this from the Shell. */
  private _createEscapeController(): Clutter.KeyController {
    const controller = new Clutter.KeyController();
    controller.connect('key-press', () => {
      const [, symbol] = controller.get_key();
      if (symbol !== Clutter.KEY_Escape) return Clutter.EVENT_PROPAGATE;

      this.close();
      return Clutter.EVENT_STOP;
    });
    return controller;
  }

  private _showWindows(popup: PopupMenu.PopupMenu, app: Shell.App): void {
    // A closing window loses its actor before it leaves the app.
    const windows = this._applications
      .getWindows(app)
      .filter((window) => window.get_compositor_private());
    if (windows.length === 0) {
      this.close();
      return;
    }

    popup.box.destroy_all_children();
    popup.box.add_child(this._createCardList(windows, app));
    popup.open();
  }

  private _createCardList(windows: Meta.Window[], app: Shell.App): St.ScrollView {
    const { monitorIndex, vertical } = this._options;
    const cards = new St.BoxLayout({
      style_class: 'aurora-window-preview-list',
      orientation: vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL,
    });
    for (const window of windows) cards.add_child(this._createCard(window, app));

    const { width, height } = Main.layoutManager.getWorkAreaForMonitor(monitorIndex);
    const maxLength = Math.floor((vertical ? height : width) * MAX_WORK_AREA_FRACTION);
    return new St.ScrollView({
      style_class: 'aurora-window-preview-scroll',
      style: `${vertical ? 'max-height' : 'max-width'}: ${maxLength}px;`,
      child: cards,
      // With a single AUTOMATIC axis, St compares the child's width against the available
      // height and shows a needless scrollbar. Bars that aren't overlaid always take up space.
      hscrollbar_policy: St.PolicyType.AUTOMATIC,
      vscrollbar_policy: St.PolicyType.AUTOMATIC,
      overlay_scrollbars: true,
    });
  }

  private _createCard(window: Meta.Window, app: Shell.App): St.Widget {
    const previewLayout = new Shell.WindowPreviewLayout();
    const preview = new St.Widget({
      style_class: 'aurora-window-preview-thumbnail',
      layout_manager: previewLayout,
      x_align: Clutter.ActorAlign.CENTER,
    });
    Shell.util_set_hidden_from_pick(previewLayout.add_window(window)!, true);

    const title = new St.Label({
      style_class: 'aurora-window-preview-title',
      x_align: Clutter.ActorAlign.CENTER,
    });
    title.clutter_text.single_line_mode = true;

    const syncTitle = (): void => {
      title.text = window.title || app.get_name();
    };
    const syncSize = (): void => {
      const frame = window.get_frame_rect();
      // A window that is still opening has no size.
      const [width, height] = [Math.max(1, frame.width), Math.max(1, frame.height)];
      const scale = Math.min(MAX_PREVIEW_WIDTH / width, MAX_PREVIEW_HEIGHT / height);
      preview.set_size(Math.round(width * scale), Math.round(height * scale));
      title.width = preview.width;
    };
    window.connectObject('notify::title', syncTitle, 'size-changed', syncSize, title);
    syncTitle();
    syncSize();

    const content = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL });
    content.add_child(preview);
    content.add_child(title);
    const activateButton = new St.Button({
      style_class: 'aurora-window-preview-activate',
      child: content,
      label_actor: title,
      can_focus: true,
      x_expand: true,
      y_expand: true,
    });
    activateButton.connect('clicked', () => {
      this.close();
      Main.activateWindow(window);
    });

    const card = new St.Widget({
      style_class: 'aurora-window-preview-card',
      layout_manager: new Clutter.BinLayout(),
      reactive: true,
      track_hover: true,
    });
    card.add_child(activateButton);
    if (window.can_close()) card.add_child(this._createCloseButton(window));
    return card;
  }

  private _createCloseButton(window: Meta.Window): St.Button {
    const isRtl = Clutter.get_default_text_direction() === Clutter.TextDirection.RTL;
    const button = new St.Button({
      style_class: 'window-close aurora-window-preview-close',
      icon_name: 'preview-close-symbolic',
      accessible_name: _('Close'),
      can_focus: true,
      x_expand: true,
      y_expand: true,
      // On the right in every locale, like the close button of overview windows.
      x_align: isRtl ? Clutter.ActorAlign.START : Clutter.ActorAlign.END,
      y_align: Clutter.ActorAlign.START,
      translation_x: CLOSE_BUTTON_OFFSET,
      translation_y: -CLOSE_BUTTON_OFFSET,
    });
    button.connect('clicked', () => window.delete(global.get_current_time()));
    return button;
  }
}
