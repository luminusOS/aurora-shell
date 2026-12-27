import type Meta from 'gi://Meta';
import type Shell from 'gi://Shell';

export function createIconWeaveResolutionKey(
  wmClass: string,
  appId: string,
  title: string,
): string {
  return JSON.stringify([wmClass, appId, title]);
}

const MAX_RESOLVED_APPS = 256;

export class IconWeaveWindowRegistry {
  private readonly _mappings = new Map<Meta.Window, Shell.App>();
  private readonly _resolvedApps = new Map<string, string | null>();

  get mappings(): ReadonlyMap<Meta.Window, Shell.App> {
    return this._mappings;
  }

  /** Returns `null` for an identity known to match nothing, and `undefined` for a new one. */
  getResolvedApp(key: string): string | null | undefined {
    return this._resolvedApps.get(key);
  }

  setResolvedApp(key: string, desktopId: string | null): void {
    if (!this._resolvedApps.has(key) && this._resolvedApps.size >= MAX_RESOLVED_APPS) {
      const oldestKey = this._resolvedApps.keys().next().value;
      if (oldestKey !== undefined) this._resolvedApps.delete(oldestKey);
    }
    this._resolvedApps.set(key, desktopId);
  }

  map(window: Meta.Window, app: Shell.App): void {
    this._mappings.set(window, app);
  }

  remove(window: Meta.Window): void {
    this._mappings.delete(window);
  }

  clear(): void {
    this._mappings.clear();
    this._resolvedApps.clear();
  }
}
