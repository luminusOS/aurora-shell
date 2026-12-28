import { ClipboardManager } from '~/clipboard/clipboardManager.ts';
import { Module } from '~/module.ts';

export class ClipboardHistory extends Module {
  manager!: ClipboardManager;

  override enable(): void {
    this.manager = new ClipboardManager(this.context);
    this.scope.onDispose(() => this.manager.destroy());
    this.scope.connect(this.context.settings, 'changed::clipboard-history-persist', () => {
      // The session has a history of its own, so this changes to the other one.
      const { incognito } = this.manager;
      this.manager.destroy();
      this.manager = new ClipboardManager(this.context, incognito);
    });
  }

  override disable(): void {
    this.scope.dispose();
  }
}
