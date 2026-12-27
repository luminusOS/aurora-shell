import type ClutterNamespace from '@girs/clutter-51';

type AnimatedProperty =
  | 'height'
  | 'opacity'
  | 'rotation_angle_z'
  | 'scale_x'
  | 'scale_y'
  | 'translation_x'
  | 'translation_y'
  | 'width';

declare module '@girs/clutter-51/clutter-51' {
  export namespace Clutter {
    interface Actor {
      /**
       * Accepts the property names the Shell can match to transitions. Given the camelCase names
       * `@girs` declares, it neither cancels overwritten transitions nor waits to call onComplete.
       */
      ease(
        params: Partial<Pick<ClutterNamespace.Actor, AnimatedProperty>> & {
          duration?: number;
          delay?: number;
          mode?: ClutterNamespace.AnimationMode;
          onComplete?: () => void;
          onStopped?: (isFinished: boolean) => void;
        },
      ): void;
    }
  }
}
