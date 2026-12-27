import Clutter from 'gi://Clutter';

/** How the icons of a dash react to the pointer. */
export type MotionRecipe = {
  /** The size of the icon under the pointer. */
  scale: number;
  duration: number;
  mode: Clutter.AnimationMode;
  press: {
    /** Whether clicks on running applications have no effect. */
    launchesOnly: boolean;
    /** The size from the edge of the screen inwards while the button is down. */
    scale: number;
    opacity: number;
    duration: number;
  };
};

export type MotionProfile = 'subtle' | 'balanced' | 'expressive';

export const MOTION_RECIPES: Record<MotionProfile, MotionRecipe> = {
  subtle: {
    scale: 1.05,
    duration: 150,
    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
    press: { launchesOnly: false, scale: 1, opacity: 240, duration: 90 },
  },
  balanced: {
    scale: 1.1,
    duration: 180,
    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
    press: { launchesOnly: true, scale: 0.92, opacity: 255, duration: 90 },
  },
  expressive: {
    scale: 1.15,
    duration: 210,
    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
    press: { launchesOnly: false, scale: 0.88, opacity: 255, duration: 120 },
  },
};
