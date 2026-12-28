import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import type Gvc from 'gi://Gvc';
import St from 'gi://St';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import { VolumeMixerItem } from '~/panel/volumeMixer/mixerItem.ts';
import { gettext as _ } from '~/shared/i18n.ts';

/** Lists what the applications play. */
export class VolumeMixerPanel extends St.BoxLayout {
  static {
    GObject.registerClass({ Signals: { changed: {} } }, this);
  }

  declare emit: GObject.SignalMethods<
    this,
    St.BoxLayout['$signals'] & { changed: () => void }
  >['emit'];

  private readonly _control = Volume.getMixerControl();
  private readonly _items = new Map<number, VolumeMixerItem>();
  private readonly _emptyLabel = new St.Label({
    text: _('No audio playing'),
    style_class: 'aurora-volume-mixer-empty',
    x_align: Clutter.ActorAlign.CENTER,
    x_expand: true,
  });
  private readonly _list = new St.BoxLayout({
    style_class: 'aurora-volume-mixer-list',
    orientation: Clutter.Orientation.VERTICAL,
  });
  private readonly _scroll = new St.ScrollView({ child: this._list, x_expand: true });

  constructor() {
    super({ style_class: 'aurora-volume-mixer' });
    this.add_child(this._emptyLabel);
    this.add_child(this._scroll);

    this._control.connectObject(
      'stream-added',
      (_control: Gvc.MixerControl, id: number) => this._add(id),
      'stream-removed',
      (_control: Gvc.MixerControl, id: number) => this._remove(id),
      'stream-changed',
      () => this._sync(),
      this,
    );
    for (const { id } of this._control.get_sink_inputs()) this._add(id);
    this._sync();
  }

  get isEmpty(): boolean {
    return this._items.size === 0;
  }

  /** Quick Settings opens a menu with its minimum height, which would hide the list. */
  override vfunc_get_preferred_height(forWidth: number): [number, number] {
    const [, height] = super.vfunc_get_preferred_height(forWidth);
    return [height, height];
  }

  private _add(id: number): void {
    const stream = this._control.get_sink_inputs().find((input) => input.id === id);
    if (!stream || stream.is_event_stream) return;

    const item = new VolumeMixerItem(this._control, stream);
    this._items.set(id, item);
    this._list.add_child(item);
    this._sync();
  }

  private _remove(id: number): void {
    const item = this._items.get(id);
    if (!item) return;

    this._items.delete(id);
    item.destroy();
    this._sync();
  }

  private _sync(): void {
    for (const items of Map.groupBy(this._items.values(), (item) => item.title).values()) {
      for (const [index, item] of items.entries())
        item.syncTitle(items.length > 1 ? index + 1 : null);
    }
    this._scroll.visible = !this.isEmpty;
    this._emptyLabel.visible = this.isEmpty;
    this.emit('changed');
  }
}
