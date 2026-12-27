import GLib from 'gi://GLib';

import type { LifecycleScope, ManagedSource, SourceRemover } from '~/core/lifecycleScope.ts';

/** Runs a callback once. Scheduling another one replaces it. */
export abstract class OneShotSource {
  protected readonly _source: ManagedSource;

  constructor(
    scope: LifecycleScope,
    remove: SourceRemover = (sourceId) => GLib.source_remove(sourceId),
  ) {
    this._source = scope.manageSource(remove);
  }

  get active(): boolean {
    return this._source.active;
  }

  clear(): void {
    this._source.clear();
  }

  protected _run(callback: () => void): boolean {
    this._source.complete();
    callback();
    return GLib.SOURCE_REMOVE;
  }
}

export class ManagedTimeout extends OneShotSource {
  schedule(delayMs: number, callback: () => void, priority = GLib.PRIORITY_DEFAULT): void {
    this._source.replace(() => GLib.timeout_add(priority, delayMs, () => this._run(callback)));
  }
}

export class ManagedIdle extends OneShotSource {
  schedule(callback: () => void, priority = GLib.PRIORITY_DEFAULT_IDLE): void {
    this._source.replace(() => GLib.idle_add(priority, () => this._run(callback)));
  }
}

export function createManagedTimeout(scope: LifecycleScope): ManagedTimeout {
  return new ManagedTimeout(scope);
}

export function createManagedIdle(scope: LifecycleScope): ManagedIdle {
  return new ManagedIdle(scope);
}
