import Gio from 'gi://Gio';

import { parseClipboardUrl } from '~/clipboard/clipboardCardState.ts';
import type { ClipboardEntry } from '~/clipboard/clipboardLog.ts';
import type { ClipboardStore } from '~/clipboard/clipboardStore.ts';
import { fetchPreview } from '~/clipboard/linkPreview.ts';
import { LifecycleScope } from '~/core/lifecycleScope.ts';
import type { SettingsManager } from '~/core/settings.ts';

const ENABLED_KEY = 'clipboard-history-link-previews';
const MAX_REQUESTS = 2;

/** Loads the previews of copied links, when the user allows it. */
export class LinkPreviews {
  private readonly _scope = new LifecycleScope();
  private readonly _requests = new Map<ClipboardEntry, Gio.Cancellable>();

  constructor(
    private readonly _store: ClipboardStore,
    private readonly _settings: SettingsManager,
  ) {
    _store.connectObject(
      'copied',
      (_source: ClipboardStore, entry: ClipboardEntry) => void this._load(entry),
      'changed',
      () => this._cancelRemoved(),
      this,
    );
    this._scope.onDispose(() => _store.disconnectObject(this));
    this._scope.connect(_settings, `changed::${ENABLED_KEY}`, () => {
      if (!_settings.getBoolean(ENABLED_KEY)) this.cancelAll();
    });
  }

  cancelAll(): void {
    for (const entry of this._requests.keys()) this._cancel(entry);
  }

  destroy(): void {
    this._scope.dispose();
    this.cancelAll();
  }

  private async _load(entry: ClipboardEntry): Promise<void> {
    if (entry.kind === 'image' || entry.preview || !parseClipboardUrl(entry.text)) return;
    if (this._requests.has(entry) || this._requests.size >= MAX_REQUESTS) return;
    if (!this._settings.getBoolean(ENABLED_KEY)) return;

    const cancellable = new Gio.Cancellable();
    this._requests.set(entry, cancellable);
    try {
      const preview = await fetchPreview(entry.text.trim(), cancellable);
      if (preview && !cancellable.is_cancelled()) this._store.setPreview(entry, preview);
    } catch {
      // The link is still useful when its site is offline or has no preview.
    } finally {
      // A cancelled request may have been followed by another one.
      if (this._requests.get(entry) === cancellable) this._requests.delete(entry);
    }
  }

  private _cancelRemoved(): void {
    for (const entry of this._requests.keys()) {
      if (!this._store.has(entry)) this._cancel(entry);
    }
  }

  private _cancel(entry: ClipboardEntry): void {
    const cancellable = this._requests.get(entry);
    this._requests.delete(entry);
    cancellable?.cancel();
  }
}
