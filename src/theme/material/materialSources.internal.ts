import type Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import type St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { MonitorGroup } from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import type { MaterialCaptureRequest } from '~/theme/material/materialCaptureRequest.internal.ts';

/**
 * What moves or fades the pictures of the windows that the overview shows on every monitor. Without
 * them, the copies would only follow the frame that shows the change.
 */
function getOverviewMovers(): (St.Adjustment | St.Widget)[] {
  const { controls } = Main.overview._overview;
  // The last one fades away for the results of a search.
  return [controls._stateAdjustment, controls._workspaceAdjustment, controls._workspacesDisplay];
}

/** Asks for a new copy when what is behind the glass changes in a region of the screen. */
export class MaterialSources {
  private readonly _groups: Clutter.Actor[] = [Main.uiGroup];
  /** Whether each source reached the region the last time it was checked. */
  private readonly _sources = new Map<Clutter.Actor, boolean>();
  private readonly _overviewMovers = getOverviewMovers();
  private _region: Mtk.Rectangle | null = null;

  constructor(
    scope: LifecycleScope,
    private readonly _request: MaterialCaptureRequest,
    glass: Clutter.Actor,
    target: Clutter.Actor,
  ) {
    scope.onDispose(() => {
      global.display.disconnectObject(this);
      for (const mover of this._overviewMovers) mover.disconnectObject(this);
      for (const group of this._groups) group.disconnectObject(this);
      for (const source of this._sources.keys()) this._disconnect(source);
    });

    this._watchGroup(global.window_group);
    this._watchGroup(Main.layoutManager.overviewGroup);

    // What is open before the glass ends up behind it, such as the previous menu, which the Shell
    // may wrap in another actor. What opens later goes on top, except for the notifications and
    // the animation between workspaces.
    for (const child of Main.uiGroup.get_children()) {
      const mayBeBehind = child.mapped || child === Main.messageTray;
      if (!mayBeBehind) continue;

      for (const actor of [child, ...child.get_children()])
        if (!target.contains(actor) && !actor.contains(glass)) this._addSource(actor);
    }
    Main.uiGroup.connectObject(
      'child-added',
      (_group: Clutter.Actor, child: Clutter.Actor) => {
        if (child instanceof MonitorGroup) this._addSource(child);
      },
      this,
    );

    global.display.connectObject('restacked', () => _request.invalidate(), this);
    for (const mover of this._overviewMovers)
      mover.connectObject('notify', () => _request.invalidate(), this);
  }

  setRegion(region: Mtk.Rectangle): void {
    this._region = region;
    for (const source of this._sources.keys()) this._sources.set(source, this._isVisible(source));
  }

  private _watchGroup(group: Clutter.Actor): void {
    this._groups.push(group);
    group.connectObject(
      'child-added',
      (_group: Clutter.Actor, child: Clutter.Actor) => this._watch(child),
      this,
    );
    for (const child of group.get_children()) this._watch(child);
  }

  private _watch(child: Clutter.Actor): void {
    if (child instanceof Meta.BackgroundGroup) {
      this._watchGroup(child);
      return;
    }

    this._addSource(child);
    // These signals do not tell which part of the source changed.
    const report = (): void => {
      if (this._sources.get(child)) this._request.invalidateIfRepainted();
    };
    if (child instanceof Meta.WindowActor) child.connectObject('damaged', report, this);
    else if (child instanceof Meta.BackgroundActor)
      child.content.background.connectObject('changed', report, this);
  }

  private _addSource(source: Clutter.Actor): void {
    if (this._sources.has(source)) return;

    this._sources.set(source, this._isVisible(source));
    source.connectObject(
      'notify',
      () => this._update(source),
      'destroy',
      () => this._forget(source),
      this,
    );
  }

  private _forget(source: Clutter.Actor): void {
    if (this._sources.get(source)) this._request.invalidate();
    this._sources.delete(source);
    this._disconnect(source);
  }

  private _disconnect(source: Clutter.Actor): void {
    source.disconnectObject(this);
    if (source instanceof Meta.BackgroundActor) source.content.background.disconnectObject(this);
  }

  private _update(source: Clutter.Actor): void {
    // Clutter maps a hidden window for as long as it paints a clone, such as those of the overview.
    if (source.is_in_clone_paint()) return;

    const wasVisible = this._sources.get(source);
    const visible = this._isVisible(source);
    this._sources.set(source, visible);
    if (wasVisible || visible) this._request.invalidate();
  }

  private _isVisible(source: Clutter.Actor): boolean {
    if (!this._region || !source.mapped) return false;
    // An actor has no place on the stage before its first layout, which is reported like any change.
    if (!source.allocation.is_initialized()) return false;

    const extents = source.get_transformed_extents();
    const area = Mtk.Rectangle.from_graphene_rect(extents, Mtk.RoundingStrategy.GROW);
    return area.overlap(this._region);
  }
}
