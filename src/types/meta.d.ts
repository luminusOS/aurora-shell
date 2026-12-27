import type {} from '@girs/meta-51';

declare module '@girs/meta-51/meta-51' {
  export namespace Meta {
    interface Compositor {
      get_background_blur_params(): [blurRadius: number, saturation: number, noise: number];
      /** Changes the blur of the windows that ask for one through ext-background-effect-v1. */
      set_background_blur_params(blurRadius: number, saturation: number, noise: number): void;
    }
  }
}
