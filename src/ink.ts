import { getStroke } from 'perfect-freehand';
import type { Point, Stroke, Tool } from './store';

export const HIGHLIGHTER_ALPHA = 0.4;
export const alphaOf = (tool: Tool) => (tool === 'highlighter' ? HIGHLIGHTER_ALPHA : 1);

/** Su carta scura il nero (e i colori quasi neri) si vede bianco: il dato non cambia, cambia solo come appare. */
export function inkColor(color: string, dark: boolean): string {
  if (!dark) return color;
  const n = parseInt(color.slice(1), 16);
  const luminance = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return luminance < 0.2 ? '#f2f2f7' : color;
}

const OPTIONS: Record<Tool, Parameters<typeof getStroke>[1]> = {
  pen: { thinning: 0.6, smoothing: 0.5, streamline: 0.5, simulatePressure: false },
  // L'evidenziatore ha larghezza costante, come un pennarello vero.
  highlighter: { thinning: 0, smoothing: 0.5, streamline: 0.5, simulatePressure: false },
};

/** Contorno del tratto (poligono), lo stesso per il canvas e per l'export PDF. */
export const outline = (tool: Tool, size: number, points: Point[], last = true): number[][] =>
  getStroke(points, { ...OPTIONS[tool], size, last });

const outlines = new WeakMap<Stroke, number[][]>();
export function strokeOutline(s: Stroke): number[][] {
  let o = outlines.get(s);
  if (!o) outlines.set(s, (o = outline(s.tool, s.size, s.points)));
  return o;
}

export const svgPath = (poly: number[][]) =>
  poly.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join('') + 'Z';

/** Sotto gli evidenziatori, sopra la penna: come su carta. */
export const paintOrder = (strokes: Stroke[]) =>
  [...strokes.filter((s) => s.tool === 'highlighter'), ...strokes.filter((s) => s.tool !== 'highlighter')];
