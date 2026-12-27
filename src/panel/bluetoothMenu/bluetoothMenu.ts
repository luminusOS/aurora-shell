import { Module } from '~/module.ts';
import { BluetoothDeviceState } from '~/panel/bluetoothMenu/deviceState.ts';
import { attachToQuickSettings } from '~/shared/quickSettings.ts';

export class BluetoothMenu extends Module {
  override enable(): void {
    attachToQuickSettings(this.scope, 'BluetoothToggle', (toggle) => this._attach(toggle));
  }

  override disable(): void {
    this.scope.dispose();
  }

  private _attach(toggle: any): void {
    const { menu, _deviceItems: items, _deviceSection: section } = toggle;
    const states = new WeakMap<object, BluetoothDeviceState>();
    const addState = (item: object) => states.set(item, new BluetoothDeviceState(item));

    menu.actor.add_style_class_name('aurora-bt-menu');
    for (const item of items.values()) addState(item);
    this.scope.connect(section.box, 'child-added', (_box: unknown, child: any) => {
      if (child.constructor.name === 'BluetoothDeviceItem') addState(child);
    });
    this.scope.onDispose(() => {
      menu.actor.remove_style_class_name('aurora-bt-menu');
      for (const item of items.values()) states.get(item)?.destroy();
    });
  }
}
