import type Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { ClipboardIndicator } from '~/clipboard/clipboardIndicator.ts';
import type { ClipboardEntry } from '~/clipboard/clipboardLog.ts';
import { ClipboardMonitor } from '~/clipboard/clipboardMonitor.ts';
import { ClipboardPanel, type ClipboardActions } from '~/clipboard/clipboardPanel.ts';
import { ClipboardStore } from '~/clipboard/clipboardStore.ts';
import { LinkPreviews } from '~/clipboard/linkPreviews.ts';
import { PasteTarget } from '~/clipboard/pasteTarget.ts';
import type { ExtensionContext } from '~/core/context.ts';
import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { ManagedIdle, ManagedTimeout } from '~/core/mainLoop.ts';
import type { SettingsManager } from '~/core/settings.ts';
import { gettext as _ } from '~/shared/i18n.ts';
import { destroyPanelButton } from '~/shared/ui/panelButton.ts';

const AUTO_PASTE_KEY = 'clipboard-history-auto-paste';
const INDICATOR_KEY = 'clipboard-history-indicator';
const PERSIST_KEY = 'clipboard-history-persist';
const SHORTCUT_KEY = 'clipboard-history-shortcut';

/** Saves what is copied and shows it in a panel. */
export class ClipboardManager implements ClipboardActions {
  readonly store: ClipboardStore;
  /** Exists only while it is open. */
  panel: ClipboardPanel | null = null;

  private readonly _settings: SettingsManager;
  private readonly _scope = new LifecycleScope();
  private readonly _pasteDelay = new ManagedTimeout(this._scope);
  private readonly _laterAction = new ManagedIdle(this._scope);
  private readonly _previews: LinkPreviews;
  private readonly _monitor: ClipboardMonitor;
  private _indicator: ClipboardIndicator | null = null;
  private _pasteTarget: PasteTarget | null = null;

  constructor({ settings, uuid }: ExtensionContext, incognito = false) {
    this._settings = settings;

    const root = settings.getBoolean(PERSIST_KEY)
      ? GLib.get_user_data_dir()
      : GLib.get_user_runtime_dir();
    this.store = new ClipboardStore(GLib.build_filenamev([root, 'aurora-shell', uuid]));
    this.store.connectObject('save-failed', () => this._warnAboutStorage(), this);
    this._scope.onDispose(() => this.store.disconnectObject(this));

    this._previews = new LinkPreviews(this.store, settings);
    this._monitor = new ClipboardMonitor(this.store, this.store.load());
    this._monitor.setPaused(incognito);

    this._scope.connect(settings, `changed::${INDICATOR_KEY}`, () => this._syncIndicator());
    this._syncIndicator();

    Main.wm.addKeybinding(
      SHORTCUT_KEY,
      settings.getRawSettings(),
      Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
      // The panel itself is a popup, which the same shortcut closes.
      Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
      () => this.togglePanel(),
    );
    this._scope.onDispose(() => Main.wm.removeKeybinding(SHORTCUT_KEY));
  }

  destroy(): void {
    this._scope.dispose();
    this.panel?.destroy();
    if (this._indicator) destroyPanelButton(this._indicator);
    this._previews.destroy();
    this._monitor.destroy();
    this.store.destroy();
  }

  openPanel(anchor?: Clutter.Actor): void {
    if (this.panel) return;

    // The panel takes the focus as soon as it opens.
    this._pasteTarget = new PasteTarget();
    this.panel = new ClipboardPanel(this.store, this, anchor);
    this.panel.connect('destroy', () => {
      this.panel = null;
      this._pasteTarget = null;
    });
  }

  togglePanel(anchor?: Clutter.Actor): void {
    if (this.panel) this.panel.destroy();
    else this.openPanel(anchor);
  }

  get incognito(): boolean {
    return this._monitor.paused;
  }

  setIncognito(active: boolean): void {
    this._monitor.setPaused(active);
    if (active) this._previews.cancelAll();
  }

  activate(entry: ClipboardEntry): void {
    const pasteTarget = this._pasteTarget;
    void this._monitor.restore(entry);
    this.panel?.destroy();

    if (entry.kind === 'text' && this._settings.getBoolean(AUTO_PASTE_KEY))
      pasteTarget?.paste(entry.text, this._pasteDelay);
  }

  togglePin(entry: ClipboardEntry): void {
    this.store.togglePin(entry);
  }

  remove(entry: ClipboardEntry): void {
    this.store.remove(entry);
  }

  runLater(action: () => void): void {
    this._laterAction.schedule(action);
  }

  clear(): void {
    this._monitor.discardPendingCaptures();
    this.store.clear();
  }

  private _syncIndicator(): void {
    if (this._indicator) destroyPanelButton(this._indicator);
    this._indicator = this._settings.getBoolean(INDICATOR_KEY)
      ? new ClipboardIndicator((indicator) => this.togglePanel(indicator))
      : null;
  }

  private _warnAboutStorage(): void {
    Main.notifyError(
      _('Clipboard History'),
      _('Could not save clipboard history. Cleared items may remain on disk.'),
    );
  }
}
