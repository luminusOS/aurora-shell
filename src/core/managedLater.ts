import Meta from 'gi://Meta';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { OneShotSource } from '~/core/mainLoop.ts';

/** Runs its callback right before the next frame. */
export class ManagedLater extends OneShotSource {
  constructor(scope: LifecycleScope) {
    super(scope, (laterId) => global.compositor.get_laters().remove(laterId));
  }

  schedule(callback: () => void): void {
    this._source.replace(() =>
      global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => this._run(callback)),
    );
  }
}

export function createManagedLater(scope: LifecycleScope): ManagedLater {
  return new ManagedLater(scope);
}
