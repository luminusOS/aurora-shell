import type Clutter from 'gi://Clutter';

import type { AuroraDash } from '~/dock/dash.ts';
import type { DockPosition } from '~/dock/dockOptions.ts';

import { MOTION_RECIPES, type MotionProfile, type MotionRecipe } from './catalog.ts';
import { IconMotion, type DashButton } from './iconMotion.ts';

/** Animates the icons of a dash under the pointer. */
export class DashMotion {
  private _recipe: MotionRecipe | null = null;
  private readonly _icons = new Map<DashButton, IconMotion>();

  constructor(
    private readonly _dash: AuroraDash,
    private readonly _position: DockPosition,
  ) {}

  /** Follows a profile, or leaves the icons still without one. */
  setProfile(profile: MotionProfile | null): void {
    const wasActive = this._recipe !== null;
    this._recipe = profile && MOTION_RECIPES[profile];
    if (this._recipe && !wasActive) this._start();
    else if (!this._recipe && wasActive) this._stop();
  }

  private _start(): void {
    const { _box: box, _dashContainer: container } = this._dash;
    // The Shell clips the icons to their row, where the one that grows has no room.
    box.clip_to_allocation = false;
    for (const actor of [box, container]) {
      for (const item of actor.get_children()) this._addItem(item);
      actor.connectObject(
        'child-added',
        (_actor: Clutter.Actor, item: Clutter.Actor) => this._addItem(item),
        this,
      );
    }
  }

  private _stop(): void {
    const { _box: box, _dashContainer: container } = this._dash;
    box.disconnectObject(this);
    container.disconnectObject(this);
    box.clip_to_allocation = true;
    for (const [button, icon] of this._icons) {
      button.disconnectObject(this);
      icon.destroy();
    }
    this._icons.clear();
  }

  private _addItem(item: Clutter.Actor): void {
    const { child: button } = item as Clutter.Actor & { child?: DashButton };
    const icon = button?.icon || button?._delegate?.icon;
    if (!button || !icon || this._icons.has(button)) return;

    this._icons.set(button, new IconMotion(button, icon, this._position, () => this._recipe!));
    button.connectObject('destroy', () => this._icons.delete(button), this);
  }
}
