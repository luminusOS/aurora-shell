import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import type { AppIcon } from 'resource:///org/gnome/shell/ui/appDisplay.js';
import { Dash, DashItemContainer } from 'resource:///org/gnome/shell/ui/dash.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { UnredirectInhibitor } from '~/core/unredirectInhibitor.ts';
import { type DashAppItem, DashApplicationController, isAppItem } from '~/dock/dashApplications.ts';
import { DashFixedItems } from '~/dock/dashFixedItems.ts';
import { isVerticalDock, selectDashIconSize } from '~/dock/dashLayout.ts';
import { DashSpringLoadCoordinator } from '~/dock/dashSpringLoad.ts';
import { DashWindowPreviewController } from '~/dock/dashWindowPreviews.ts';
import type { DockOptions, DockPosition } from '~/dock/dockOptions.ts';
import { watchWindows } from '~/shared/watchWindows.ts';

const ANIMATION_TIME = 200;
const SIDE_LABEL_GAP = 12;

/** The side of an icon's popups that carries the arrow, which is the one facing the dock. */
const POPUP_ARROW_SIDE = {
  bottom: St.Side.BOTTOM,
  left: St.Side.LEFT,
  right: St.Side.RIGHT,
} as const;

/** The dash of the Shell as a dock on a monitor, with more items and its own rules to hide. */
export class AuroraDash extends Dash {
  static {
    GObject.registerClass(this);
  }

  declare emit: GObject.SignalMethods<
    this,
    Dash['$signals'] & { 'icon-size-changed': () => void }
  >['emit'];

  private _maxIconSize: number;
  private readonly _position: DockPosition;
  private readonly _isFlush: boolean;
  private _isDraggingItem = false;
  private _dashBox: St.Widget | null = this._box;
  private readonly _fixedItems: DashFixedItems;
  private readonly _applications: DashApplicationController;
  private readonly _windowPreviews: DashWindowPreviewController | null;
  private readonly _unredirectInhibitor = new UnredirectInhibitor(global.compositor);

  constructor(scope: LifecycleScope, monitorIndex: number, options: DockOptions) {
    super();
    scope.onDispose(() => this.destroy());

    const { position } = options;
    const vertical = isVerticalDock(position);

    this._maxIconSize = options.maxIconSize;
    this._position = position;
    this._isFlush = options.mode === 'always-show';

    this.add_style_class_name(`dock-${position}`);
    if (this._isFlush) this.add_style_class_name('flush-mode');
    this.x_align = Clutter.ActorAlign.CENTER;
    this.y_align = Clutter.ActorAlign.CENTER;
    if (vertical) this._layOutVertically();
    this._linkShowAppsButton();

    this.connect('notify::mapped', () => this._unredirectInhibitor.setInhibited(this.mapped));
    scope.onDispose(() => {
      this._unredirectInhibitor.release();
      // The Shell only removes it when the drag ends, which may be after the dash.
      if (this._dragMonitor) DND.removeDragMonitor(this._dragMonitor);
    });

    // Destroying a parent actor destroys this one from C without calling destroy(). Being a
    // plain connection, this one outlives the dash's own destroy signal.
    this._box.connect('destroy', () => (this._dashBox = null));

    const redisplay = (): void => this._queueRedisplay();
    scope.connect(global.display, 'window-entered-monitor', redisplay);
    scope.connect(global.workspace_manager, 'active-workspace-changed', redisplay);
    watchWindows(scope, (window, windowScope) =>
      windowScope.connect(window, 'workspace-changed', redisplay),
    );

    this._applications = new DashApplicationController(
      options.showOnAllMonitors ? monitorIndex : null,
    );
    // Stock Dash only asks this object which apps are running, so answer for this dock's scope.
    this._appSystem = { get_running: () => this._applications.getRunning() } as Shell.AppSystem;
    new DashSpringLoadCoordinator(scope, this._box, this._applications);
    this._windowPreviews = options.windowPreviews
      ? new DashWindowPreviewController(scope, this._applications, { monitorIndex, vertical })
      : null;
    this._fixedItems = new DashFixedItems(scope, this, options, redisplay);
  }

  /** Lays the dash out in a column, since the stock one is always a row. */
  private _layOutVertically(): void {
    this._dashContainer.orientation = Clutter.Orientation.VERTICAL;
    (this._box.layout_manager as Clutter.BoxLayout).orientation = Clutter.Orientation.VERTICAL;
    this._dashContainer.x_expand = true;
    this._dashContainer.x_align = Clutter.ActorAlign.FILL;
    this._box.x_expand = true;
    // The background follows the container's height, which must not grow to fill the dash.
    this._dashContainer.y_expand = false;
    this._dashContainer.y_align = Clutter.ActorAlign.CENTER;
    this._box.y_expand = false;

    this._background.x_align = Clutter.ActorAlign.CENTER;
    const sizer = this._background.get_first_child()!;
    sizer.clear_constraints();
    sizer.add_constraint(
      new Clutter.BindConstraint({
        source: this._showAppsIcon.icon,
        coordinate: Clutter.BindCoordinate.WIDTH,
      }),
    );
    sizer.add_constraint(
      new Clutter.BindConstraint({
        source: this._dashContainer,
        coordinate: Clutter.BindCoordinate.HEIGHT,
      }),
    );
  }

  /** Leaves the app grid to the button of the hidden stock dash, which the overview tracks. */
  private _linkShowAppsButton(): void {
    const stockButton = Main.overview.dash.showAppsButton;
    const syncChecked = (): void => {
      this.showAppsButton.checked = stockButton.checked;
    };
    stockButton.connectObject('notify::checked', syncChecked, this);
    syncChecked();

    this.showAppsButton.connect('clicked', () => {
      if (Main.overview.visible) stockButton.checked = !stockButton.checked;
      else Main.overview.showApps();
    });
  }

  /** Whether what is being dragged can be dropped on the dock or on the window of an app in it. */
  acceptsDrag(source: unknown): boolean {
    return source === Main.xdndHandler || this._getPinnableApp(source) !== null;
  }

  private _getPinnableApp(source: unknown): Shell.App | null {
    const app = Dash.getAppFromSource(source) as Shell.App | null;
    if (!app || app.is_window_backed() || !global.settings.is_writable('favorite-apps'))
      return null;

    return app;
  }

  setMaxIconSize(maxIconSize: number): void {
    if (this._maxIconSize === maxIconSize) return;

    this._maxIconSize = maxIconSize;
    this._redisplay();
  }

  /** Goes on with the animations of icons that come or go, after something else stopped them. */
  resumeAnimations(): void {
    for (const item of this._getAppItems()) {
      if (item.animatingOut) item.animateOutAndDestroy();
      else item.show(true);
    }
  }

  /** Whether hiding now would take the dock away from the user. */
  isInUse(): boolean {
    return this._isDraggingItem || this._isPointerOver() || this._isMenuOpen();
  }

  override _queueRedisplay(): void {
    if (!this._dashBox) return;

    super._queueRedisplay();
  }

  private _isMenuOpen(): boolean {
    return Boolean(
      this._windowPreviews?.isOpen ||
      this._fixedItems.menuOpen ||
      this._getAppItems().some((item) => item.child._menu?.isOpen),
    );
  }

  private _isPointerOver(): boolean {
    if (!this._dashContainer.mapped) return false;

    const [x, y] = global.get_pointer();
    return this._dashContainer
      .get_transformed_extents()
      .contains_point(new Graphene.Point({ x, y }));
  }

  override _onItemDragBegin(): void {
    this._isDraggingItem = true;
    super._onItemDragBegin();
  }

  override _onItemDragEnd(): void {
    super._onItemDragEnd();
    this._isDraggingItem = false;
  }

  override _hookUpLabel(item: DashItemContainer, appIcon?: AppIcon): void {
    super._hookUpLabel(item, appIcon);

    const showLabel = item.showLabel.bind(item);
    item.showLabel = () => {
      // The Shell's hover timer outlives an item that is removed under the pointer.
      if (item.animatingOut || !item.label) return;

      if (this._isFlush) item.label.add_style_class_name('flush-mode');
      if (isVerticalDock(this._position)) this._showSideLabel(item);
      else showLabel();
    };
  }

  private _getAppItems(): DashAppItem[] {
    return this._dashBox ? this._dashBox.get_children().filter(isAppItem) : [];
  }

  override _createAppItem(app: Shell.App): DashItemContainer {
    const item = super._createAppItem(app) as DashAppItem;
    const appIcon = item.child;

    appIcon._popupMenuSide = POPUP_ARROW_SIDE[this._position];
    if (this._position !== 'bottom') {
      appIcon._dot.x_align =
        this._position === 'left' ? Clutter.ActorAlign.START : Clutter.ActorAlign.END;
      appIcon._dot.y_align = Clutter.ActorAlign.CENTER;
    }

    // The Shell leaves it on the screen, or hidden for good.
    appIcon.connect('destroy', () => appIcon._menu?.destroy());
    this._applications.installActivation(appIcon);
    this._windowPreviews?.attach(item);
    this._animateWhileVisible(item, app);
    return item;
  }

  /**
   * Stock Dash only animates items inside the overview. Outside it, animate the apps that
   * start or quit, but not those that merely move or leave this dock's scope.
   */
  private _animateWhileVisible(item: DashItemContainer, app: Shell.App): void {
    const isOnScreen = (): boolean => this.visible && this.opacity > 0;
    const isMoving = this._getAppItems().some(
      (other) => !other.animatingOut && other.child.app === app,
    );
    const animatesIn = this._shownInitially && isOnScreen() && !isMoving;
    const show = item.show.bind(item);
    item.show = (animate) => show(animate || animatesIn);

    const destroy = item.destroy.bind(item);
    item.destroy = () => {
      const animatesOut =
        app.state !== Shell.AppState.RUNNING &&
        isOnScreen() &&
        !item.animatingOut &&
        !Main.overview.animationInProgress;
      if (animatesOut) item.animateOutAndDestroy();
      else destroy();
    };
  }

  /**
   * Mirrors the stock method, but honors the configured size, fits columns as well as rows and
   * counts the fixed items. Only the length can run out: a dock may be as thick as its work area.
   */
  override _adjustIconSize(): void {
    const vertical = isVerticalDock(this._position);
    const maxLength = vertical ? this._maxHeight : this._maxWidth;
    if (maxLength === -1) return;

    const icons = [
      ...this._getAppItems()
        .filter((item) => !item.animatingOut)
        .map((item) => item.child.icon),
      ...this._fixedItems.icons.map((item) => item.icon),
      this._showAppsIcon.icon,
    ];

    // Every button surrounds its icon with the same padding, so measure the one always there.
    const { icon: showAppsIcon, toggleButton } = this._showAppsIcon;
    toggleButton.ensure_style();
    showAppsIcon.icon!.ensure_style();
    const [, , iconWidth, iconHeight] = showAppsIcon.icon!.get_preferred_size();
    const [, , buttonWidth, buttonHeight] = toggleButton.get_preferred_size();
    const padding = vertical ? buttonHeight - iconHeight : buttonWidth - iconWidth;

    const themeNode = this.get_theme_node();
    const length = vertical
      ? themeNode.adjust_for_height(maxLength)
      : themeNode.adjust_for_width(maxLength);
    const iconSize = selectDashIconSize(
      this._maxIconSize,
      length / icons.length - padding,
      St.ThemeContext.get_for_stage(global.stage).scale_factor,
    );
    if (iconSize === this.iconSize) return;

    const scale = this.iconSize / iconSize;
    this.iconSize = iconSize;
    this.emit('icon-size-changed');

    const animate =
      this._shownInitially && Main.overview.visible && !Main.overview.animationInProgress;
    for (const icon of icons) {
      icon.setIconSize(iconSize);
      if (!animate) continue;

      const texture = icon.icon!;
      const [width, height] = texture.get_size();
      texture.set_size(width * scale, height * scale);
      texture.ease({
        width,
        height,
        duration: ANIMATION_TIME,
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
      });
    }
  }

  override _redisplay(): void {
    if (!this._dashBox) return;

    // The stock method places new icons as if there was no separator, and then moves it back.
    if (this._separator) this._box.set_child_at_index(this._separator, -1);
    super._redisplay();

    for (const { child: icon } of this._getAppItems())
      icon._dot.visible = this._applications.getWindows(icon.app).length > 0;
    this._syncSeparator();
  }

  private _syncSeparator(): void {
    if (!this._separator) return;

    // The theme sets its thickness.
    if (isVerticalDock(this._position)) this._separator.set_size(this.iconSize, -1);
    else this._separator.set_size(-1, this.iconSize);
    this._separator.x_align = Clutter.ActorAlign.CENTER;
  }

  /** Mirrors the stock method, which can only place the placeholder along a row. */
  override handleDragOver(
    source: unknown,
    actor: Clutter.Actor,
    x: number,
    y: number,
    time: number,
  ): DND.DragMotionResult {
    if (!isVerticalDock(this._position)) return super.handleDragOver(source, actor, x, y, time);

    const app = this._getPinnableApp(source);
    if (!app) return DND.DragMotionResult.NO_DROP;

    let { height } = this._box;
    let count = this._box.get_n_children();
    for (const extra of [this._dragPlaceholder, this._separator]) {
      if (!extra) continue;

      height -= extra.height;
      count--;
    }

    const favorites = AppFavorites.getAppFavorites().getFavorites();
    const currentPosition = favorites.indexOf(app);
    const slot = height > 0 ? Math.floor((y * count) / height) : 0;
    const position = Math.min(slot, favorites.length);
    const staysInPlace =
      currentPosition !== -1 && (position === currentPosition || position === currentPosition + 1);
    if (staysInPlace) {
      this._clearDragPlaceholder();
      return DND.DragMotionResult.CONTINUE;
    }

    if (position !== this._dragPlaceholderPos && this._animatingPlaceholdersCount === 0) {
      const isNew = !this._dragPlaceholder;
      this._dragPlaceholder?.destroy();
      this._dragPlaceholder = new DashItemContainer();
      this._dragPlaceholder.setChild(
        new St.Bin({
          style_class: 'placeholder',
          width: this.iconSize / 2,
          height: this.iconSize,
        }),
      );
      this._dragPlaceholderPos = position;
      this._box.insert_child_at_index(this._dragPlaceholder, position);
      this._dragPlaceholder.show(isNew);
    }
    return this._dragPlaceholder ? DND.DragMotionResult.MOVE_DROP : DND.DragMotionResult.NO_DROP;
  }

  private _showSideLabel(item: DashItemContainer): void {
    const { label } = item;
    label.text = item._labelText;
    label.opacity = 0;
    label.show();

    const [itemX, itemY] = item.get_transformed_position();
    const x =
      this._position === 'left'
        ? itemX + item.width + SIDE_LABEL_GAP
        : itemX - label.width - SIDE_LABEL_GAP;
    const y = itemY + Math.round((item.height - label.height) / 2);
    label.set_position(x, Math.min(Math.max(y, 0), global.stage.height - label.height));
    label.ease({
      opacity: 255,
      duration: ANIMATION_TIME,
      mode: Clutter.AnimationMode.EASE_OUT_QUAD,
    });
  }
}
