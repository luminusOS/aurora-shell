import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedTimeout } from '~/core/mainLoop.ts';
import type { SettingsManager } from '~/core/settings.ts';
import { TrayIconItem, type TrayItem } from '~/desktop/trayIcons/trayIconItem.ts';
import { TrayIconRow } from '~/desktop/trayIcons/trayIconRow.ts';
import { gettext as _ } from '~/shared/i18n.ts';
import { destroyPanelButton } from '~/shared/ui/panelButton.ts';
import { SharedTooltip } from '~/shared/ui/sharedTooltip.ts';

const TOGGLE_DURATION_MS = 600;

/** The tray, where a chevron shows the icons that do not fit within the limit. */
export class TrayContainer extends PanelMenu.Button {
  static {
    GObject.registerClass(this);
  }

  private readonly _collapseTimeout;
  private readonly _tooltip = new SharedTooltip('aurora-tray-tooltip');
  private readonly _icons = new Map<string, TrayIconItem>();
  private readonly _row = new TrayIconRow();
  private readonly _arrow = new St.Icon({ icon_name: 'pan-end-symbolic', icon_size: 14 });
  private readonly _chevron = new St.Button({
    child: this._arrow,
    style_class: 'aurora-tray-chevron',
    accessible_name: _('Hidden Icons'),
    can_focus: true,
  });
  private readonly _scroll = new Clutter.ScrollController({
    flags:
      Clutter.ScrollControllerFlags.SCROLL_HORIZONTAL |
      Clutter.ScrollControllerFlags.SCROLL_VERTICAL |
      Clutter.ScrollControllerFlags.DISCRETE,
  });
  private _expanded = false;

  constructor(
    scope: LifecycleScope,
    private readonly _settings: SettingsManager,
  ) {
    super(0, _('Tray Icons'), true);
    scope.onDispose(() => destroyPanelButton(this));
    scope.onDispose(() => this._tooltip.destroy());
    this._collapseTimeout = createManagedTimeout(scope);
    this.accessible_role = Atk.Role.TOOL_BAR;
    // The focus goes to what is inside, which also has highlights of its own.
    this.can_focus = false;
    this.track_hover = false;

    this._chevron.add_accessible_state(Atk.StateType.EXPANDABLE);
    this._arrow.set_pivot_point(0.5, 0.5);
    this._arrow.rotation_angle_z = 180;
    const box = new St.BoxLayout({ style_class: 'aurora-tray-container' });
    box.add_child(this._chevron);
    box.add_child(this._row);
    this.add_child(box);

    this._chevron.connect('clicked', () => {
      this._collapseTimeout.clear();
      this._setExpanded(!this._expanded);
    });
    this._scroll.connect('scroll', (_controller, _sprite, _source, dx, dy) => {
      this._collapseTimeout.clear();
      this._row.scrollBy(dx || dy);
    });
    this.add_action(this._scroll);

    const syncCount = () => this._syncCount();
    this._row.connectObject('child-added', syncCount, 'child-removed', syncCount, this);
    this._row.hadjustment.connectObject(
      'changed',
      () => (this._scroll.enabled = this._row.hidesIcons),
      this,
    );

    scope.connect(_settings, 'changed::tray-icons-limit', syncCount);
    const syncImages = () => {
      for (const { image } of this._icons.values()) this._syncImage(image);
    };
    scope.connect(_settings, 'changed::tray-icons-icon-size', syncImages);
    scope.connect(_settings, 'changed::tray-icons-recolor-symbolic-pixmaps', syncImages);
    this._syncCount();
  }

  /** Adds the icon of an item, or updates the one with the same ID. */
  setItem(item: TrayItem): void {
    const icon = this._icons.get(item.id) || this._addIcon(item);
    const alreadyAsked = icon.needsAttention;
    icon.update(item);
    this._tooltip.follow(icon, item.tooltip);
    if (icon.needsAttention && !alreadyAsked) this._reveal(icon);
  }

  removeItem(id: string): void {
    // An application may leave before its icon shows.
    this._icons.get(id)?.leave();
    this._icons.delete(id);
  }

  /** The Shell would leave the tray on the arrow keys, skipping its other icons. */
  _onMenuKeyPress(): boolean {
    return Clutter.EVENT_PROPAGATE;
  }

  /** The Shell would choose by position, which means nothing for an icon that is scrolled away. */
  override vfunc_navigate_focus(from: Clutter.Actor | null, direction: St.DirectionType): boolean {
    const { LEFT, RIGHT, TAB_BACKWARD, TAB_FORWARD } = St.DirectionType;
    if (direction !== LEFT && direction !== RIGHT)
      return super.vfunc_navigate_focus(from, direction);

    const start = this.text_direction === Clutter.TextDirection.RTL ? RIGHT : LEFT;
    return super.vfunc_navigate_focus(from, direction === start ? TAB_BACKWARD : TAB_FORWARD);
  }

  private _addIcon(item: TrayItem): TrayIconItem {
    const icon = new TrayIconItem(item);
    this._syncImage(icon.image);
    icon.connect('clicked', () => this._collapseTimeout.clear());
    icon.connect('popup-menu', () => this._collapseTimeout.clear());
    icon.connect('key-focus-in', () => this._row.scrollIntoView(icon));

    this._icons.set(item.id, icon);
    this._row.add_child(icon);
    icon.appear();
    return icon;
  }

  private _syncImage(image: TrayIconItem['image']): void {
    image.setOptions(
      this._settings.getInt('tray-icons-icon-size'),
      this._settings.getBoolean('tray-icons-recolor-symbolic-pixmaps'),
    );
  }

  private _syncCount(): void {
    const count = this._row.get_n_children();
    this._row.limit = this._settings.getInt('tray-icons-limit');
    this._chevron.visible = count > this._row.limit;
    this.visible = count > 0;
  }

  private _setExpanded(expanded: boolean): void {
    this._expanded = expanded;
    if (expanded) this._chevron.add_accessible_state(Atk.StateType.EXPANDED);
    else this._chevron.remove_accessible_state(Atk.StateType.EXPANDED);

    const animation = {
      duration: TOGGLE_DURATION_MS,
      mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
    };
    this._row.ease_property('expansion', expanded ? 1 : 0, animation);
    this._arrow.ease({ ...animation, rotation_angle_z: expanded ? 0 : 180 });
  }

  /** Expands the tray for a while if that is what it takes to show an icon. */
  private _reveal(icon: TrayIconItem): void {
    const isHidden = !this._expanded && !this._row.isInView(icon);
    if (isHidden) this._setExpanded(true);
    else if (!this._collapseTimeout.active) return;

    const seconds = this._settings.getInt('tray-icons-attention-timeout');
    this._collapseTimeout.schedule(seconds * 1000, () => this._setExpanded(false));
  }
}
