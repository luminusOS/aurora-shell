import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { ManagedTimeout } from '~/core/mainLoop.ts';

const SHOW_DELAY_MS = 300;
const GAP = 4;

/** One tooltip for many widgets, which shows below the one that is hovered or focused. */
export class SharedTooltip extends St.Label {
  static {
    GObject.registerClass(this);
  }

  private readonly _scope = new LifecycleScope();
  private readonly _showTimeout = new ManagedTimeout(this._scope);
  private _widget: St.Widget | null = null;

  constructor(styleClass: string) {
    super({ style_class: styleClass, visible: false });
    Main.uiGroup.add_child(this);
  }

  /** Following a widget again changes its text. */
  follow(widget: St.Widget, text: string): void {
    const leave = () => {
      if (this._widget === widget) this.close();
    };
    const sync = () => {
      if (widget.hover || widget.has_key_focus()) this._open(widget, text);
      else leave();
    };

    widget.disconnectObject(this);
    widget.connectObject(
      'notify::hover',
      sync,
      'key-focus-in',
      sync,
      'key-focus-out',
      sync,
      'destroy',
      leave,
      this,
    );
    sync();
  }

  close(): void {
    this._widget = null;
    this._showTimeout.clear();
    this.hide();
  }

  override destroy(): void {
    this._scope.dispose();
    super.destroy();
  }

  private _open(widget: St.Widget, text: string): void {
    const isWaiting = this._showTimeout.active && this._widget === widget;
    this._widget = widget;
    this.text = text;
    if (this.visible) this._show(widget);
    else if (!isWaiting) this._showTimeout.schedule(SHOW_DELAY_MS, () => this._show(widget));
  }

  private _show(widget: St.Widget): void {
    // Hidden widgets have no style yet, which would give the text the wrong width.
    this.visible = this.text !== '';
    if (!this.visible) return;

    const [x, y] = widget.get_transformed_position();
    const [width, height] = widget.get_transformed_size();
    const [, labelWidth] = this.get_preferred_width(-1);
    const monitor = Main.layoutManager.findMonitorForActor(widget)!;
    const lastX = monitor.x + monitor.width - labelWidth;
    const centeredX = x + (width - labelWidth) / 2;
    this.set_position(
      Math.round(Math.max(monitor.x, Math.min(centeredX, lastX))),
      y + height + GAP,
    );
  }
}
