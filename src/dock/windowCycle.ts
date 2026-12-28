/** Chooses which window of an app each click on its Dock icon focuses. */
export class WindowCycle<T> {
  /** The visiting order, starting with the window returned last. */
  private _ring: readonly T[] = [];

  /**
   * Expects the app's windows with the most recently used first. Focusing a window
   * reorders that list, so a walk keeps the order it started with.
   */
  next(windows: readonly T[], focused: T | null): T | undefined {
    if (focused === null || !windows.includes(focused)) {
      this._ring = [];
      return windows[0];
    }

    const [last, upcoming] = this._ring;
    const continues = last === focused && upcoming !== undefined && windows.includes(upcoming);
    const others = continues ? this._ring.slice(1) : windows.filter((window) => window !== focused);
    this._ring = [...others, focused];
    return this._ring[0];
  }
}
