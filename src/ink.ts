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
// Penna senza pressione: variazione leggera, e in media un po' più sottile di prima (chiesto dopo averla provata sull'iPad).
const SIMULATED = { thinning: 0.3, scale: 0.62 };

/**
 * La pressione vera c'è solo se cambia: le penne senza sensore (e il mouse) mandano sempre lo stesso valore,
 * e il tratto verrebbe sottile e tutto uguale, come un tecnigrafo. Allora la si ricava dalla velocità, come l'inchiostro.
 */
const hasPressure = (points: Point[]) => points.some((p) => p[2] !== points[0][2]);

/** Contorno del tratto (poligono), lo stesso per il canvas e per l'export PDF. */
export function outline(tool: Tool, size: number, points: Point[], last = true): number[][] {
  if (tool === 'highlighter' || hasPressure(points)) return getStroke(points, { ...OPTIONS[tool], size, last });
  // I punti vanno senza pressione: se no il valore fisso decide lo spessore dell'inizio del tratto.
  return getStroke(points.map(([x, y]) => [x, y]),
    { ...OPTIONS.pen, thinning: SIMULATED.thinning, size: size * SIMULATED.scale, last, simulatePressure: true });
}

const outlines = new WeakMap<Stroke, number[][]>();
export function strokeOutline(s: Stroke): number[][] {
  let o = outlines.get(s);
  if (!o) outlines.set(s, (o = outline(s.tool, s.size, s.points)));
  return o;
}

/**
 * Contorno chiuso con curve che passano per i punti medi tra un vertice e l'altro.
 * Con segmenti dritti le curve scritte veloci (pochi campioni) diventano poligoni: una "o" a sette lati.
 */
export function svgPath(poly: number[][]): string {
  const n = poly.length;
  const xy = ([x, y]: number[]) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  if (n < 3) return poly.map((p, i) => (i ? 'L' : 'M') + xy(p)).join('') + 'Z';
  const mid = (i: number) => { const a = poly[i % n], b = poly[(i + 1) % n]; return xy([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); };
  let d = 'M' + mid(0);
  for (let i = 1; i <= n; i++) d += 'Q' + xy(poly[i % n]) + ' ' + mid(i);
  return d + 'Z';
}

/** Sotto gli evidenziatori, sopra la penna: come su carta. */
export const paintOrder = (strokes: Stroke[]) =>
  [...strokes.filter((s) => s.tool === 'highlighter'), ...strokes.filter((s) => s.tool !== 'highlighter')];
