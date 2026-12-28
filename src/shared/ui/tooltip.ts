import GObject from 'gi://GObject';
import type St from 'gi://St';
import { Tooltip as ShellTooltip } from 'resource:///org/gnome/shell/ui/screenshot.js';

/** The Shell's tooltip, which here also follows the keyboard focus of its widget. */
export class Tooltip extends ShellTooltip {
  static {
    GObject.registerClass(this);
  }

  constructor(widget: St.Widget, text: string) {
    super(widget, { text, style_class: 'screenshot-ui-tooltip', visible: false });

    widget.connect('key-focus-in', () => this.open());
    widget.connect('key-focus-out', () => this.close());
    widget.connect('destroy', () => this.destroy());
  }

  override open(): void {
    // The first of both reasons already opened it.
    if (!this._widget.hover || !this._widget.has_key_focus()) super.open();
  }

  override close(): void {
    if (!this._widget.hover && !this._widget.has_key_focus()) super.close();
  }

  override destroy(): void {
    // The Shell leaves the timeout that opens the tooltip running.
    super.close();
    super.destroy();
  }
}
