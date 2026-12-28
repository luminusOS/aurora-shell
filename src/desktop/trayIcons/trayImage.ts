import GdkPixbuf from 'gi://GdkPixbuf';
import type Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { isSymbolic, paint, type Color } from '~/desktop/trayIcons/symbolicPixels.ts';

/** An icon that also sizes the images of applications, and can give symbolic ones its color. */
export class TrayImage extends St.Icon {
  static {
    GObject.registerClass(this);
  }

  private _source: Gio.Icon | null = null;
  private _recolors = true;
  private _painted = '';

  constructor() {
    super({ fallback_icon_name: 'application-x-executable-symbolic' });
    this.connect('style-changed', () => this._sync());
    this.connect('resource-scale-changed', () => this._sync());
  }

  setSource(source: Gio.Icon | null): void {
    this._source = source;
    this._painted = '';
    this._sync();
  }

  setOptions(size: number, recolors: boolean): void {
    this.icon_size = size;
    this._recolors = recolors;
    this._sync();
  }

  private _sync(): void {
    if (!(this._source instanceof GdkPixbuf.Pixbuf)) this.gicon = this._source;
    // It has no style before that, and getting one calls this again.
    else if (this.get_stage()) this._paint(this._source);
  }

  private _paint(image: GdkPixbuf.Pixbuf): void {
    const { scale_factor: scaleFactor } = St.ThemeContext.get_for_stage(global.stage);
    const size = this.icon_size * Math.ceil(scaleFactor * this.get_resource_scale());
    const { red, green, blue } = this.get_theme_node().get_foreground_color();
    const color: Color | null = this._recolors ? [red, green, blue] : null;

    // The style changes even when the pointer enters the icon.
    const key = `${size} ${color}`;
    if (key === this._painted) return;

    this._painted = key;
    this.gicon = render(image, size, color);
  }
}

function render(image: GdkPixbuf.Pixbuf, size: number, color: Color | null): GdkPixbuf.Pixbuf {
  const scaled = image.scale_simple(size, size, GdkPixbuf.InterpType.BILINEAR)!;
  if (!color || !image.has_alpha || !isSymbolic(image.get_pixels())) return scaled;

  return GdkPixbuf.Pixbuf.new_from_bytes(
    paint(scaled.get_pixels(), color),
    GdkPixbuf.Colorspace.RGB,
    true,
    8,
    size,
    size,
    scaled.rowstride,
  );
}
