import type Clutter from 'gi://Clutter';

export interface Size {
  width: number;
  height: number;
}

export interface Rectangle extends Size {
  x: number;
  y: number;
}

export function rectanglesEqual(first: Rectangle, second: Rectangle): boolean {
  return (
    first.x === second.x &&
    first.y === second.y &&
    first.width === second.width &&
    first.height === second.height
  );
}

/** Rectangles that only share an edge do not overlap. */
export function rectanglesOverlap(first: Rectangle, second: Rectangle): boolean {
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
}

/** Where the actor is on the stage, with all of its transformations. */
export function getStageRectangle(actor: Clutter.Actor): Rectangle {
  const extents = actor.get_transformed_extents();
  return {
    x: extents.get_x(),
    y: extents.get_y(),
    width: extents.get_width(),
    height: extents.get_height(),
  };
}
