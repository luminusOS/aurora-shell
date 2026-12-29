import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { CaptureOverlay } from '~/capture/captureOverlay.ts';
import { Module } from '~/module.ts';

export class CaptureTools extends Module {
  overlay!: CaptureOverlay;

  override enable(): void {
    this.overlay = new CaptureOverlay(this.scope, Main.screenshotUI, this.context.settings);
  }

  override disable(): void {
    this.scope.dispose();
  }
}
