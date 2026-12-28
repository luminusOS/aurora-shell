import type { MaterialLook } from '~/theme/material/materialSpec.internal.ts';

/**
 * Gives the blur of the glass to the windows that ask Mutter for one. An extension cannot make
 * other windows translucent.
 */
export class WindowBlur {
  private readonly _defaults = global.compositor.get_background_blur_params();

  setLook(look: MaterialLook | null): void {
    const [radius, saturation, noise] = this._defaults;
    global.compositor.set_background_blur_params(look?.radius || radius, saturation, noise);
  }
}
