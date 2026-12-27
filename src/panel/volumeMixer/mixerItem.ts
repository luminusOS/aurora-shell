import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import type Gvc from 'gi://Gvc';
import St from 'gi://St';
import { QuickSlider } from 'resource:///org/gnome/shell/ui/quickSettings.js';

import { gettext as _ } from '~/shared/i18n.ts';

const AMPLIFY_KEY = 'allow-volume-above-100-percent';
const UNMUTED_LEVEL = 0.25;

/** For silence, each third of the normal volume, and more than that. */
const ICONS = [
  'audio-volume-muted-symbolic',
  'audio-volume-low-symbolic',
  'audio-volume-medium-symbolic',
  'audio-volume-high-symbolic',
  'audio-volume-overamplified-symbolic',
];

/** What an application plays, with its volume. */
export class VolumeMixerItem extends St.BoxLayout {
  static {
    GObject.registerClass(this);
  }

  private readonly _icon = new St.Icon({ style_class: 'aurora-volume-mixer-app-icon' });
  private readonly _label = new St.Label({
    style_class: 'aurora-volume-mixer-label',
    y_align: Clutter.ActorAlign.CENTER,
  });
  private readonly _volume = new QuickSlider({ iconReactive: true });
  private readonly _sliderMovedId: number;
  private readonly _soundSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.sound' });

  constructor(
    private readonly _control: Gvc.MixerControl,
    private readonly _stream: Gvc.MixerStream,
  ) {
    super({ style_class: 'aurora-volume-mixer-item', orientation: Clutter.Orientation.VERTICAL });

    const header = new St.BoxLayout({ style_class: 'aurora-volume-mixer-header' });
    header.add_child(this._icon);
    header.add_child(this._label);
    this.add_child(header);
    this.add_child(this._volume);

    const { menu, slider } = this._volume;
    // The Shell does not destroy the menu that comes with each slider.
    this._volume.connect('destroy', () => menu.destroy());
    this._volume.connectObject('icon-clicked', () => this._toggleMuted(), this);
    this._sliderMovedId = slider.connect('notify::value', () => this._setLevel(slider.value));

    _stream.connectObject(
      'notify::is-muted',
      () => this._syncVolume(),
      'notify::volume',
      () => this._syncVolume(),
      this,
    );
    this._soundSettings.connectObject(`changed::${AMPLIFY_KEY}`, () => this._syncMaximum(), this);
    this._syncMaximum();
  }

  get title(): string {
    const { name, description } = this._stream;
    if (name && description && name !== description) return `${name} — ${description}`;

    return name || description || _('Unknown');
  }

  /** Shows what plays, and which one it is when others have the same title. */
  syncTitle(number: number | null): void {
    this._icon.gicon = this._stream.get_gicon();
    this._label.text = number ? `${this.title} · ${_('Audio')} ${number}` : this.title;
    this._volume.slider.accessible_name = this._label.text;
  }

  private _setLevel(level: number): void {
    const volume = level * this._control.get_vol_max_norm();
    if (this._stream.set_volume(volume)) this._stream.push_volume();
    this._setMuted(volume < 1);
  }

  private _setMuted(isMuted: boolean): void {
    if (this._stream.is_muted === isMuted) return;

    // While it waits for the server, a stream that is still muted would take the slider to zero.
    this._stream.is_muted = isMuted;
    this._stream.change_is_muted(isMuted);
  }

  private _toggleMuted(): void {
    if (this._stream.is_muted && this._stream.volume === 0) this._setLevel(UNMUTED_LEVEL);
    else this._setMuted(!this._stream.is_muted);
  }

  private _syncVolume(): void {
    const { is_muted: isMuted, volume } = this._stream;
    const { slider } = this._volume;
    const level = isMuted ? 0 : volume / this._control.get_vol_max_norm();
    slider.block_signal_handler(this._sliderMovedId);
    slider.value = level;
    slider.unblock_signal_handler(this._sliderMovedId);
    this._volume.iconName = ICONS[Math.min(Math.ceil(level * 3), ICONS.length - 1)]!;
    this._volume.iconLabel = isMuted ? _('Unmute') : _('Mute');
  }

  private _syncMaximum(): void {
    const isAmplified = this._soundSettings.get_boolean(AMPLIFY_KEY);
    this._volume.slider.maximumValue = isAmplified
      ? this._control.get_vol_max_amplified() / this._control.get_vol_max_norm()
      : 1;
    this._syncVolume();
  }
}
