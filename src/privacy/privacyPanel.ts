import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Module } from '~/module.ts';

const FADE_TIME = 200;

/** Hides what the panel tells while the screen is shared, except from the pointer. */
export class PrivacyPanel extends Module {
  override enable(): void {
    const { panel } = Main;
    const { screenSharing: indicator } = panel.statusArea;
    if (!indicator) return;

    const { _leftBox: left, _centerBox: center, _rightBox: right } = panel as any;
    const fade = (opacity: number, duration = FADE_TIME): void => {
      const items = right.get_children().filter((item: unknown) => item !== indicator.container);
      for (const actor of [left, center, ...items])
        actor.ease({ opacity, duration, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
    };
    let hasPointer = false;
    const sync = (): void => fade(hasPointer || !indicator.visible ? 255 : 0);

    const motionController = new Clutter.MotionController();
    motionController.connect('enter', () => {
      hasPointer = true;
      sync();
    });
    motionController.connect('leave', () => {
      hasPointer = false;
      if (!Main.overview.visible) sync();
    });
    panel.add_action(motionController);
    this.scope.onDispose(() => {
      panel.remove_action(motionController);
      fade(255, 0);
    });

    this.scope.connect(indicator, 'notify::visible', () => {
      // A pointer that was already there did not ask for the panel.
      hasPointer = false;
      sync();
    });
    this.scope.connect(Main.overview, 'hidden', sync);
    sync();
  }

  override disable(): void {
    this.scope.dispose();
  }
}
