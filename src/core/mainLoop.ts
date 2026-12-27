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

export interface ManagedTimeoutBatch {
  replace(delays: readonly number[], callback: () => void): void;
  clear(): void;
}

class ManagedTimeoutBatchImpl implements ManagedTimeoutBatch {
  private _sourceIds: Set<number> | null = new Set();

  replace(delays: readonly number[], callback: () => void): void {
    this.clear();
    if (!this._sourceIds) return;

    for (const delay of delays) {
      const sourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
        if (!this._sourceIds) return GLib.SOURCE_REMOVE;

        this._sourceIds.delete(sourceId);
        callback();
        return GLib.SOURCE_REMOVE;
      });
      this._sourceIds.add(sourceId);
    }
  }

  clear(): void {
    if (!this._sourceIds) return;

    for (const sourceId of this._sourceIds) {
      removeSource(sourceId);
    }
    this._sourceIds.clear();
  }

  dispose(): void {
    if (!this._sourceIds) return;

    this.clear();
    this._sourceIds = null;
  }
}

export function removeSource(sourceId: number): 0 {
  if (sourceId !== 0) GLib.source_remove(sourceId);
  return 0;
}

/**
 * Registers one replaceable GLib source with an owner's LifecycleScope.
 *
 * ManagedSource.replace() removes the previous source before creating another one,
 * and LifecycleScope.dispose() removes every source still active on disable/destroy.
 */
export function createManagedSource(scope: LifecycleScope): ManagedSource {
  return scope.manageSource(removeSource);
}

export function createManagedTimeoutBatch(scope: LifecycleScope): ManagedTimeoutBatch {
  const batch = new ManagedTimeoutBatchImpl();
  scope.onDispose(() => batch.dispose());
  return batch;
}
