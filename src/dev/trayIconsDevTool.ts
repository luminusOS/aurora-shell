import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { ManagedIdle } from '~/core/mainLoop.ts';
import type { TrayContainer } from '~/desktop/trayIcons/trayContainer.ts';
import type { TrayItem } from '~/desktop/trayIcons/trayIconItem.ts';
import { action, type RuntimeAction } from '~/dev/protocol.ts';

type FakeItem = TrayItem & { needsAttention: boolean };

const FAKE_ICON_NAMES = [
  'face-smile-symbolic',
  'computer-symbolic',
  'network-wireless-symbolic',
  'audio-headphones-symbolic',
  'bluetooth-symbolic',
  'camera-symbolic',
  'mail-unread-symbolic',
  'printer-symbolic',
] as const;

export class TrayIconsDevTool {
  readonly key = 'tray-icons';
  readonly title = 'Tray Icons';

  private readonly _scope = new LifecycleScope();
  private readonly _removeIdle = new ManagedIdle(this._scope);
  private readonly _items = new Map<string, FakeItem>();
  private _tray: TrayContainer | null = null;
  private _counter = 0;
  private _attentionEnabled = false;

  describe() {
    const tray = this._getTray();
    const items = [...this._items.values()];
    const details = [
      tray ? `${items.length} fake icons` : 'Tray unavailable',
      ...items.map(({ tooltip, needsAttention }) => tooltip + (needsAttention ? ' (alert)' : '')),
    ];

    const isEmpty = items.length === 0;
    const actions: RuntimeAction[] = [
      action('addRandomFakeIcon', 'Add Random Icon', () => this.addRandomFakeIcon(), !tray),
      action(
        'tray-attention',
        this._attentionEnabled ? 'Alerts On' : 'Alert Icons',
        () => this.toggleAttentionOnAll(),
        isEmpty,
        this._attentionEnabled,
      ),
      action('removeAllFakeIcons', 'Remove All', () => this.removeAllFakeIcons(), isEmpty),
    ];
    return { details, actions };
  }

  destroy(): void {
    this._scope.dispose();
    this.removeAllFakeIcons();
  }

  addRandomFakeIcon(): string | null {
    const iconName = FAKE_ICON_NAMES[Math.floor(Math.random() * FAKE_ICON_NAMES.length)]!;
    return this.addFakeIcon(iconName);
  }

  addFakeIcon(iconName: string): string | null {
    const tray = this._getTray();
    if (!tray) return null;

    const id = `devtool-fake-${this._counter++}`;
    // The Shell still uses the entry after this, so its icon cannot go away yet.
    const remove = () => this._removeIdle.schedule(() => this.removeFakeIcon(id));
    const item: FakeItem = {
      id,
      icon: Gio.ThemedIcon.new(iconName),
      tooltip: `DevTool: ${iconName}`,
      needsAttention: this._attentionEnabled,
      activate: () => {},
      getMenu: async () => [{ label: 'Remove Icon', enabled: true, activate: remove }],
    };
    this._items.set(id, item);
    tray.setItem(item);
    return id;
  }

  removeFakeIcon(id: string): void {
    const tray = this._getTray();
    if (!tray || !this._items.delete(id)) return;

    tray.removeItem(id);
    if (this._items.size === 0) this._attentionEnabled = false;
  }

  removeAllFakeIcons(): void {
    for (const id of this.fakeItemIds) this.removeFakeIcon(id);
  }

  toggleAttentionOnAll(): void {
    const tray = this._getTray();
    if (!tray) return;

    this._attentionEnabled = !this._attentionEnabled;
    for (const item of this._items.values()) {
      item.needsAttention = this._attentionEnabled;
      tray.setItem(item);
    }
  }

  get fakeItemIds(): string[] {
    return [...this._items.keys()];
  }

  /** Turning the module off drops its tray, and with it the fake items. */
  private _getTray(): TrayContainer | null {
    const tray = (Main.panel.statusArea as any)['aurora-tray-icons'] || null;
    if (tray !== this._tray) {
      this._tray = tray;
      this._items.clear();
      this._attentionEnabled = false;
    }
    return tray;
  }
}
