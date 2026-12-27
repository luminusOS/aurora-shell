import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

const SCROLL_DURATION_MS = 150;

/** The icons of the tray, of which only the newest ones show until it expands. */
export class TrayIconRow extends St.BoxLayout {
  static {
    GObject.registerClass(
      {
        Properties: {
          expansion: GObject.ParamSpec.double(
            'expansion',
            null,
            null,
            GObject.ParamFlags.READWRITE,
            0,
            1,
            0,
          ),
        },
      },
      this,
    );
  }

  declare expansion: number;
  private _limit = 1;
  private _hiddenNewer = 0;

  constructor() {
    super({ style_class: 'aurora-tray-icon-row' });

    // With an adjustment, the row clips its icons and can scroll them.
    this.hadjustment = new St.Adjustment({ actor: this });
    this.hadjustment.connect('changed', () => this._showNewest());
    this.connect('notify::expansion', () => this.queue_relayout());
  }

  get limit(): number {
    return this._limit;
  }

  set limit(limit: number) {
    this._limit = limit;
    this.queue_relayout();
  }

  get hidesIcons(): boolean {
    return this._scrollRange > 0;
  }

  /** Scrolls to icons that are older by this many, or newer if it is negative. */
  scrollBy(icons: number): void {
    this._scrollTo(this._hiddenNewer + icons);
  }

  isInView(icon: Clutter.Actor): boolean {
    const newer = this._countNewer(icon);
    return newer >= this._hiddenNewer && newer < this._hiddenNewer + this._visibleCount;
  }

  scrollIntoView(icon: Clutter.Actor): void {
    const newer = this._countNewer(icon);
    const lowest = newer - this._visibleCount + 1;
    this._scrollTo(Math.max(lowest, Math.min(this._hiddenNewer, newer)));
  }

  override vfunc_get_preferred_width(_forHeight: number): [number, number] {
    const count = this.get_n_children();
    const collapsed = Math.min(this._limit, count);
    const visible = collapsed + (count - collapsed) * this.expansion;
    return [this._widthOf(Math.min(1, count)), this._widthOf(visible)];
  }

  override vfunc_allocate(box: Clutter.ActorBox): void {
    const [, wanted] = this.get_preferred_width(-1);
    if (box.get_width() < wanted) {
      // In a full panel, leave a gap instead of showing part of an icon.
      const gap = (box.get_width() + this._spacing) % this._stride;
      if (this.text_direction === Clutter.TextDirection.RTL) box.x2 -= gap;
      else box.x1 += gap;
    }
    super.vfunc_allocate(box);
  }

  private get _spacing(): number {
    return (this.layout_manager as Clutter.BoxLayout).spacing;
  }

  /** From one icon to the next. All of them have the same width. */
  private get _stride(): number {
    const [, iconWidth] = this.get_first_child()!.get_preferred_width(-1);
    return iconWidth + this._spacing;
  }

  private _widthOf(icons: number): number {
    return icons === 0 ? 0 : Math.round(icons * this._stride - this._spacing);
  }

  private get _visibleCount(): number {
    return Math.floor((this.hadjustment.page_size + this._spacing) / this._stride);
  }

  private get _scrollRange(): number {
    return this.hadjustment.upper - this.hadjustment.page_size;
  }

  private _countNewer(icon: Clutter.Actor): number {
    return this.get_n_children() - 1 - this.get_children().indexOf(icon);
  }

  private _showNewest(): void {
    this._hiddenNewer = 0;
    this.hadjustment.remove_transition('value');
    this.hadjustment.value = this.hadjustment.upper;
  }

  private _scrollTo(hiddenNewer: number): void {
    const range = this._scrollRange;
    const highest = Math.ceil(range / this._stride);
    this._hiddenNewer = Math.max(0, Math.min(hiddenNewer, highest));
    this.hadjustment.ease(Math.max(0, range - this._hiddenNewer * this._stride), {
      duration: SCROLL_DURATION_MS,
      mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
    });
  }
}
