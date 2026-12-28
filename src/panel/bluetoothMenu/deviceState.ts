import Clutter from 'gi://Clutter';
import St from 'gi://St';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { createManagedIdle, createManagedTimeout } from '~/core/mainLoop.ts';
import { overrideMethod } from '~/core/overrideMethod.ts';
import { createIcon, loadIcon } from '~/shared/icons.ts';

const FRAME_MS = 250;
const FRAMES = 4;

/**
 * Shows the battery of a Bluetooth device and whether it is connected, in place of its icon, text
 * and spinner. A click on the item no longer closes the menu.
 */
export class BluetoothDeviceState {
  private readonly _scope = new LifecycleScope();
  private readonly _nextFrame = createManagedTimeout(this._scope);
  private readonly _settled = createManagedIdle(this._scope);
  private readonly _children: Clutter.Actor[];
  private readonly _battery = new St.Label({
    style_class: 'aurora-bt-battery-label',
    y_align: Clutter.ActorAlign.CENTER,
  });
  private readonly _icon = createIcon('bbm-bluetooth-symbolic', {
    style_class: 'popup-menu-icon aurora-bt-state-icon',
    y_align: Clutter.ActorAlign.CENTER,
  });

  /** @param _item is a `BluetoothDeviceItem` of the Shell. */
  constructor(private readonly _item: any) {
    const { _device: device, _icon: icon, _subtitle: subtitle, _spinner: spinner } = _item;
    this._children = _item.get_children();
    // The Shell would show them again if they were only hidden.
    const replaced: Clutter.Actor[] = [icon, subtitle, spinner];
    for (const child of replaced) _item.remove_child(child);
    _item.add_child(this._battery);
    _item.add_child(this._icon);

    // The menu closes on the signal that this emits.
    overrideMethod(this._scope, _item, 'activate', () => () => {
      _item
        ._toggleConnected()
        .catch((e: unknown) => logger.error(`${e}`, { prefix: 'BluetoothMenu' }));
    });

    const sync = () => this._sync(device, spinner.visible);
    this._scope.connect(device, 'notify::battery-percentage', sync);
    this._scope.connect(device, 'notify::connected', sync);
    this._scope.connect(spinner, 'notify::visible', () => {
      // It stops before the device tells that it is connected.
      if (spinner.visible) sync();
      else this._settled.schedule(sync);
    });
    this._scope.connect(_item, 'destroy', () => {
      this._scope.dispose();
      for (const child of replaced) child.destroy();
    });
    sync();
  }

  /** Gives the item back to the Shell. */
  destroy(): void {
    this._scope.dispose();
    this._battery.destroy();
    this._icon.destroy();
    for (const [position, child] of this._children.entries()) {
      if (!child.get_parent()) this._item.insert_child_at_index(child, position);
    }
  }

  private _sync(
    {
      connected,
      battery_percentage: percentage,
    }: { connected: boolean; battery_percentage: number },
    isBusy: boolean,
  ): void {
    // While it connects, a device tells 0% before it knows.
    this._battery.visible = connected && percentage > 0;
    this._battery.text = `${Math.round(percentage)}%`;

    if (connected || isBusy) this._icon.add_style_class_name('active');
    else this._icon.remove_style_class_name('active');

    if (!isBusy) {
      this._nextFrame.clear();
      this._icon.gicon = loadIcon(`bbm-bluetooth-${connected ? 'connected-' : ''}symbolic`);
    } else if (!this._nextFrame.active) {
      this._animate(connected ? 'disconnecting' : 'connecting');
    }
  }

  private _animate(action: string, frame = 1): void {
    this._icon.gicon = loadIcon(`bbm-bluetooth-${action}-${frame}-symbolic`);
    this._nextFrame.schedule(FRAME_MS, () => this._animate(action, (frame % FRAMES) + 1));
  }
}
