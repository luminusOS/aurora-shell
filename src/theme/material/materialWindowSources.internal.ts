import type Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import type St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { MonitorGroup } from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';

import type { MaterialCaptureRequest } from '~/theme/material/materialCaptureRequest.internal.ts';

/** The animation between workspaces covers the windows with a group of clones. */
type Source = Meta.WindowActor | Meta.BackgroundActor | MonitorGroup;

/** What moves or fades the pictures of the windows that the overview shows on every monitor. */
function getOverviewMovers(): (St.Adjustment | St.Widget)[] {
  const { controls } = Main.overview._overview;
  return [controls._stateAdjustment, controls._workspaceAdjustment, controls._searchController];
}

/** Asks for a new copy when the windows or wallpapers that a region of the screen shows change. */
export class MaterialWindowSources {
  private readonly _groups: Clutter.Actor[] = [];
  /** Whether each source reached the region the last time it was checked. */
  private readonly _sources = new Map<Source, boolean>();
  private readonly _overviewMovers = getOverviewMovers();
  private _region: Mtk.Rectangle | null = null;

  constructor(private readonly _request: MaterialCaptureRequest) {
    this._watchGroup(global.window_group);
    this._watchGroup(Main.uiGroup);
    global.display.connectObject('restacked', () => _request.invalidate(), this);
    for (const mover of this._overviewMovers)
      mover.connectObject('notify', () => _request.invalidate(), this);
  }

  destroy(): void {
    global.display.disconnectObject(this);
    for (const mover of this._overviewMovers) mover.disconnectObject(this);
    for (const group of this._groups) group.disconnectObject(this);
    for (const source of this._sources.keys()) this._disconnect(source);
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
      'child-removed',
      (_group: Clutter.Actor, child: Clutter.Actor) => this._forget(child),
      this,
    );
    for (const child of group.get_children()) this._watch(child);
  }

  private _watch(child: Clutter.Actor): void {
    if (child instanceof Meta.BackgroundGroup) {
      this._watchGroup(child);
    } else if (child instanceof Meta.WindowActor) {
      this._addSource(child);
      child.connectObject('damaged', () => this._reportIfVisible(child), this);
    } else if (child instanceof Meta.BackgroundActor) {
      this._addSource(child);
      child.content.background.connectObject('changed', () => this._reportIfVisible(child), this);
    } else if (child instanceof MonitorGroup) {
      this._addSource(child);
    }
  }

  private _addSource(source: Source): void {
    this._sources.set(source, this._isVisible(source));
    source.connectObject('notify', () => this._update(source), this);
  }

  /** Forgets a source that is gone, which was reported when it was unmapped. */
  private _forget(child: Clutter.Actor): void {
    const source = child as Source;
    if (this._sources.delete(source)) this._disconnect(source);
  }

  private _disconnect(source: Source): void {
    source.disconnectObject(this);
    if (source instanceof Meta.BackgroundActor) source.content.background.disconnectObject(this);
  }

  private _update(source: Source): void {
    // Clutter maps a hidden window for as long as it paints a clone, such as those of the overview.
    if (source.is_in_clone_paint()) {
      this._request.invalidateAfterPaint();
      return;
    }

    const wasVisible = this._sources.get(source);
    const visible = this._isVisible(source);
    this._sources.set(source, visible);
    if (wasVisible || visible) this._request.invalidate();
  }

  private _reportIfVisible(source: Source): void {
    if (this._sources.get(source)) this._request.invalidate();
  }

  private _isVisible(source: Source): boolean {
    if (!this._region || !source.mapped) return false;
    // An actor has no place on the stage before its first layout, which is reported like any change.
    if (!source.allocation.is_initialized()) return false;

    const extents = source.get_transformed_extents();
    const area = Mtk.Rectangle.from_graphene_rect(extents, Mtk.RoundingStrategy.GROW);
    return area.overlap(this._region);
  }
}
