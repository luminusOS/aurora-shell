import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const BOX_CLASS = 'aurora-clock-pill-box';

const positions = new WeakMap<Clutter.Actor, number>();

function getClock(): St.Label {
  return Main.panel.statusArea.dateMenu!._clockDisplay;
}

/** The box takes the look of the pill from the clock, so that it covers everything in it. */
function wrapClock(clock: St.Label): St.Widget {
  const parent = clock.get_parent() as St.Widget;
  if (parent.has_style_class_name(BOX_CLASS)) return parent;

  const box = new St.BoxLayout({
    style_class: `clock ${BOX_CLASS}`,
    y_align: Clutter.ActorAlign.CENTER,
    y_expand: true,
  });
  clock.remove_style_class_name('clock');
  parent.replace_child(clock, box);
  box.add_child(clock);
  return box;
}

/** Shows a widget before the clock of the panel if `position` is negative, or else after it. */
export function placeBesideClock(widget: St.Widget, position: number): void {
  const box = wrapClock(getClock());
  if (widget.get_parent()) box.remove_child(widget);

  positions.set(widget, position);
  const next = box.get_children().find((child) => (positions.get(child) || 0) > position);
  if (next) box.insert_child_below(widget, next);
  else box.add_child(widget);
}

/** Destroys a widget that is beside the clock. */
export function removeFromClock(widget: St.Widget): void {
  widget.destroy();

  const clock = getClock();
  const box = clock.get_parent()!;
  if (box.get_n_children() > 1) return;

  box.remove_child(clock);
  clock.add_style_class_name('clock');
  box.get_parent()!.replace_child(box, clock);
  box.destroy();
}
