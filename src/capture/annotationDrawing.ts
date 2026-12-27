import Cairo from 'cairo';
import Cogl from 'gi://Cogl';
import {
  getEnds,
  getFontSize,
  getLine,
  getStampRadius,
  getStrokeWidth,
} from '~/capture/annotationGeometry.ts';
import type { Annotation } from '~/capture/annotationModel.ts';
import type { Rectangle } from '~/shared/geometry.ts';

const HIGHLIGHTER_ALPHA = 115;

export function drawAnnotations(cr: Cairo.Context, annotations: readonly Annotation[]): void {
  cr.setLineCap(Cairo.LineCap.ROUND);
  cr.setLineJoin(Cairo.LineJoin.ROUND);
  cr.selectFontFace('Sans', Cairo.FontSlant.NORMAL, Cairo.FontWeight.BOLD);
  for (const annotation of annotations) drawAnnotation(cr, annotation);
}

function drawAnnotation(cr: Cairo.Context, annotation: Annotation): void {
  const [start, end] = getEnds(annotation);
  const [, color] = Cogl.Color.from_string(annotation.color);
  if (annotation.tool === 'highlighter') color.alpha = HIGHLIGHTER_ALPHA;
  cr.setSourceColor(color);
  cr.setLineWidth(getStrokeWidth(annotation));
  // Text drawn before leaves a current point, which would be joined to this annotation.
  cr.newPath();

  switch (annotation.tool) {
    case 'rectangle':
      cr.rectangle(start.x, start.y, end.x - start.x, end.y - start.y);
      cr.stroke();
      break;
    case 'solid-rectangle':
      cr.rectangle(start.x, start.y, end.x - start.x, end.y - start.y);
      cr.fill();
      break;
    case 'text': {
      const size = getFontSize(annotation);
      cr.setFontSize(size);
      for (const [index, line] of annotation.text.split('\n').entries()) {
        cr.moveTo(start.x, start.y + size * (index + 1));
        cr.showText(line);
      }
      break;
    }
    case 'stamp': {
      const radius = getStampRadius(annotation);
      cr.arc(start.x, start.y, radius, 0, Math.PI * 2);
      cr.fill();

      const label = String(annotation.counter);
      cr.setSourceRGB(1, 1, 1);
      cr.setFontSize(radius * 1.15);
      const { width, height, xBearing, yBearing } = cr.textExtents(label);
      cr.moveTo(start.x - width / 2 - xBearing, start.y - height / 2 - yBearing);
      cr.showText(label);
      break;
    }
    default:
      for (const { x, y } of getLine(annotation)) cr.lineTo(x, y);
      cr.stroke();
  }
}

export function drawOcrWords(cr: Cairo.Context, words: readonly Rectangle[]): void {
  cr.setLineWidth(1);
  cr.newPath();
  for (const { x, y, width, height } of words) {
    cr.rectangle(x - 2, y - 2, width + 4, height + 4);
    cr.setSourceRGBA(0.2, 0.65, 1, 0.24);
    cr.fillPreserve();
    cr.setSourceRGBA(0.55, 0.85, 1, 0.8);
    cr.stroke();
  }
}
