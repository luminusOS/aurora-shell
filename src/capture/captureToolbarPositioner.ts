import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Mtk from 'gi://Mtk';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { ScreenshotUI } from 'resource:///org/gnome/shell/ui/screenshot.js';
import type { Point } from '~/capture/annotationModel.ts';
import { CAPTURE_MARGIN, placeToolbar } from '~/capture/capturePlacement.ts';
import { getStageRectangle, type Rectangle, type Size } from '~/shared/geometry.ts';

/** Keeps the toolbar next to the selected area, or where the user dragged it. */
export class CaptureToolbarPositioner extends Clutter.Constraint {
  static {
    GObject.registerClass(this);
  }

  private _dragged: Point | null = null;

  constructor(private readonly _ui: ScreenshotUI) {
    super();
  }

  /** Moves the toolbar to a point on the stage, or back next to the selected area. */
  moveTo(position: Point | null): void {
    this._dragged = position;
    this.get_actor()?.queue_relayout();
  }

  override vfunc_update_allocation(toolbar: Clutter.Actor, box: Clutter.ActorBox): void {
    const { primaryMonitor } = Main.layoutManager;
    if (!primaryMonitor) return;

    const [, , width, height] = toolbar.get_preferred_size();
    const { x, y } = this._findPosition({ width, height }, primaryMonitor);
    // The parent of the toolbar covers the primary monitor.
    box.init_rect(
      Math.round(x) - primaryMonitor.x,
      Math.round(y) - primaryMonitor.y,
      width,
      height,
    );
  }

  private _findPosition(toolbar: Size, primaryMonitor: Rectangle): Point {
    if (this._dragged) {
      const { x, y } = this._dragged;
      const monitor = getMonitorFor({ x, y, ...toolbar });
      return {
        x: Math.clamp(x, monitor.x, monitor.x + monitor.width - toolbar.width),
        y: Math.clamp(y, monitor.y, monitor.y + monitor.height - toolbar.height),
      };
    }

    if (this._ui._selectionButton.checked) {
      const [x, y, width, height] = this._ui._areaSelector.getGeometry();
      const selection = { x, y, width, height };
      const panel = getStageRectangle(this._ui._panel);
      return placeToolbar(toolbar, selection, getMonitorFor(selection), panel);
    }

    return {
      x: primaryMonitor.x + (primaryMonitor.width - toolbar.width) / 2,
      y: primaryMonitor.y + CAPTURE_MARGIN,
    };
  }
}

/** The monitor that shows most of the rectangle. */
export function getMonitorFor(rectangle: Rectangle): Rectangle {
  const { display } = global;
  const index = display.get_monitor_index_for_rect(new Mtk.Rectangle(rectangle));
  return display.get_monitor_geometry(index);
}
