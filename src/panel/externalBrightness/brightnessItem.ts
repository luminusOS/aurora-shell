import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import type Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { PopupBaseMenuItem } from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { QuickSlider } from 'resource:///org/gnome/shell/ui/quickSettings.js';
import type { Slider } from 'resource:///org/gnome/shell/ui/slider.js';

import { gettext as _ } from '~/shared/i18n.ts';

import { combinedBrightness, shiftBrightness } from './brightnessLevels.ts';
import type { ExternalDisplays } from './externalDisplays.ts';

const ICON_NAME = 'display-brightness-symbolic';

/** The brightness of one display: a scale of GNOME's brightness manager or an external display. */
type BrightnessScale = GObject.Object & {
  readonly name: string;
  readonly monitor: Meta.LogicalMonitor | null;
  /** Only external displays can be paused, or have to be confirmed. */
  readonly isPaused?: boolean;
  readonly isConfirmed?: boolean;
  value: number;
};

/**
 * Calls `onMoved` when the user moves the slider. The function it returns shows another level,
 * after the user releases the slider if they are dragging it.
 */
function bindSlider(slider: Slider, onMoved: (level: number) => void): (level: number) => void {
  let shown = slider.value;
  let latest = shown;
  let isDragged = false;

  const show = (level: number) => {
    latest = level;
    if (isDragged) return;

    shown = level;
    slider.value = level;
  };
  slider.connectObject(
    'notify::value',
    () => {
      if (slider.value === shown) return;

      shown = slider.value;
      onMoved(shown);
    },
    'drag-begin',
    () => {
      isDragged = true;
    },
    'drag-end',
    () => {
      isDragged = false;
      show(latest);
    },
    slider,
  );
  return show;
}

/** Each call hides the OSD on the monitors it leaves out, so it takes every one that changed. */
function showOsd(scales: readonly BrightnessScale[]): void {
  const levels: Record<number, { level: number }> = {};
  for (const { monitor, value } of scales) {
    if (monitor) levels[monitor.get_number()] = { level: value };
  }
  if (Object.keys(levels).length > 0)
    Main.osdWindowManager.show(Gio.ThemedIcon.new(ICON_NAME), null, levels);
}

/** The slider of one display, below its name. */
class BrightnessRow extends PopupBaseMenuItem {
  static {
    GObject.registerClass(this);
  }

  constructor(scale: BrightnessScale) {
    super({ reactive: false, can_focus: false });

    const label = new St.Label({
      style_class: 'aurora-external-brightness-label',
      x_align: Clutter.ActorAlign.START,
    });
    const item = new QuickSlider({ iconName: ICON_NAME, x_expand: true });
    // The Shell does not destroy the menu that comes with each slider.
    item.connect('destroy', () => item.menu.destroy());
    const content = new St.BoxLayout({
      orientation: Clutter.Orientation.VERTICAL,
      x_expand: true,
    });
    content.add_child(label);
    content.add_child(item);
    this.add_child(content);

    const { slider } = item;
    const show = bindSlider(slider, (level) => {
      scale.value = level;
      showOsd([scale]);
    });
    const sync = () => {
      label.text = scale.name;
      slider.accessible_name = _('Brightness of %s').format(scale.name);
      slider.reactive = !scale.isPaused;
      slider.can_focus = !scale.isPaused;
      show(scale.value);
    };
    scale.connectObject('notify::value', sync, this);
    sync();
  }
}

/**
 * Takes the place of GNOME's brightness slider while there are external displays. It moves every
 * display by the same difference, and its menu has a slider for each one.
 */
export class CombinedBrightnessItem extends QuickSlider {
  static {
    GObject.registerClass(this);
  }

  private readonly _rows = new Map<BrightnessScale, BrightnessRow>();
  private readonly _show = bindSlider(this.slider, (level) => this._shiftAll(level));
  /** What a drag asked of each display, which may refuse it or change on its own meanwhile. */
  private _askedLevels: Map<BrightnessScale, number> | null = null;

  constructor(
    private readonly _displays: ExternalDisplays,
    private readonly _nativeItem: QuickSlider,
  ) {
    super({
      iconName: ICON_NAME,
      style_class: 'quick-slider aurora-external-brightness-master',
      menuEnabled: true,
    });
    this.set_property('menu-button-accessible-name', _('Open brightness menu'));
    this.slider.accessible_name = _('Brightness');
    this.menu.setHeader(ICON_NAME, _('Brightness'));
    this.slider.connectObject(
      'drag-begin',
      () => {
        this._askedLevels = new Map();
      },
      'drag-end',
      () => {
        this._askedLevels = null;
      },
      this,
    );

    // GNOME shows its own item again in its handler of this signal, which is older than this one.
    Main.brightnessManager.connectObject('changed', () => this._sync(), this);
    _displays.connectObject('changed', () => this._sync(), this);
    this._sync();
  }

  override destroy(): void {
    this._showNativeItem();
    // Neither does Quick Settings destroy the menus of its items.
    this.menu.destroy();
    super.destroy();
  }

  private get _activeScales(): BrightnessScale[] {
    return [...this._rows.keys()].filter(({ isPaused }) => !isPaused);
  }

  private _sync(): void {
    const { list: displays } = this._displays;
    // GNOME replaces its scales whenever the monitors change.
    const scales: BrightnessScale[] = [...Main.brightnessManager.scales, ...displays];
    for (const [scale, row] of this._rows) {
      if (scales.includes(scale)) continue;

      row.destroy();
      this._rows.delete(scale);
    }
    for (const [position, scale] of scales.entries()) {
      if (this._rows.has(scale)) continue;

      const row = new BrightnessRow(scale);
      this._rows.set(scale, row);
      this.menu.addMenuItem(row, position);
      scale.connectObject('notify::value', () => this._syncLevel(), row);
    }
    this._syncLevel();

    this.visible = displays.length > 0;
    if (this.visible) {
      this._nativeItem.menu.close();
      this._nativeItem.hide();
    } else {
      this.menu.close();
      this._showNativeItem();
    }
  }

  private _showNativeItem(): void {
    this._nativeItem.visible = Main.brightnessManager.globalScale !== null;
  }

  private _syncLevel(): void {
    this._show(combinedBrightness(this._activeScales.map(({ value }) => value)));
  }

  private _shiftAll(to: number): void {
    const scales = this._activeScales;
    const levels = this._askedLevels || new Map<BrightnessScale, number>();
    for (const scale of scales) {
      if (!levels.has(scale)) levels.set(scale, scale.value);
    }
    const from = combinedBrightness(scales.map((scale) => levels.get(scale)!));
    // External displays refuse changes until they are confirmed. If only some of them took this one,
    // the difference between them would change.
    const isDetecting = scales.some(({ isConfirmed }) => isConfirmed === false);
    for (const scale of scales) {
      const level = shiftBrightness(levels.get(scale)!, from, to);
      levels.set(scale, level);
      if (!isDetecting || scale.isConfirmed === undefined) scale.value = level;
    }
    this._syncLevel();
    showOsd(scales);
  }
}
