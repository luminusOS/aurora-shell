import GnomeDesktop from 'gi://GnomeDesktop';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';

const getMinute = () => Math.floor(Date.now() / 60_000);

/** Calls `onMinute` when each minute starts. Unlike a timer, it does not lag after a suspension. */
export function watchMinutes(scope: LifecycleScope, onMinute: () => void): void {
  let last = getMinute();
  // The clock ticks every second if the panel shows the seconds.
  scope.connect(new GnomeDesktop.WallClock(), 'notify::clock', () => {
    const minute = getMinute();
    if (minute === last) return;

    last = minute;
    onMinute();
  });
}
