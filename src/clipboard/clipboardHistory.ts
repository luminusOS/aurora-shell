import { ClipboardManager } from '~/clipboard/clipboardManager.ts';
import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { Module } from '~/module.ts';

export class ClipboardHistory extends Module {
  manager!: ClipboardManager;
  private _managerScope = new LifecycleScope();

  override enable(): void {
    this.scope.onDispose(() => this._managerScope.dispose());
    this._start(false);
    // The session has a history of its own, so this changes to the other one.
    this.scope.connect(this.context.settings, 'changed::clipboard-history-persist', () =>
      this._start(this.manager.incognito),
    );
  }

  override disable(): void {
    this.scope.dispose();
  }

  private _start(incognito: boolean): void {
    this._managerScope.dispose();
    this._managerScope = new LifecycleScope();
    this.manager = new ClipboardManager(this._managerScope, this.context, incognito);
  }
}
