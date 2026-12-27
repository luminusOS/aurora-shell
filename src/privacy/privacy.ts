import type { ExtensionContext } from '~/core/context.ts';
import { followSettings } from '~/core/settings.ts';
import { Module } from '~/module.ts';
import { DndOnShare } from '~/privacy/dndOnShare.ts';
import { PrivacyPanel } from '~/privacy/privacyPanel.ts';

/** Protects the user while the screen is shared. */
export class PrivacyModule extends Module {
  override enable(): void {
    this._enableWith('privacy-dnd-on-share', DndOnShare);
    this._enableWith('privacy-panel', PrivacyPanel);
  }

  override disable(): void {
    this.scope.dispose();
  }

  /** Enables a part for as long as its setting is on. */
  private _enableWith(key: string, Part: new (context: ExtensionContext) => Module): void {
    const { settings } = this.context;
    let part: Module | null = null;
    this.scope.onDispose(() => part?.disable());

    followSettings(this.scope, settings, [key], () => {
      part?.disable();
      part = settings.getBoolean(key) ? new Part(this.context) : null;
      part?.enable();
    });
  }
}
