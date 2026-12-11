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

// streamline 0: l'inchiostro arriva proprio sotto la punta. Con lo streamline la fine del tratto inseguiva la punta
// e cambiava forma dopo, "si porta dietro quello che scrivo" (iPad, 11 dic). La morbidezza la dà smoothPoints.
const OPTIONS: Record<Tool, Parameters<typeof getStroke>[1]> = {
  pen: { thinning: 0.6, smoothing: 0.5, streamline: 0, simulatePressure: false, last: true },
  // L'evidenziatore ha larghezza costante, come un pennarello vero.
  highlighter: { thinning: 0, smoothing: 0.5, streamline: 0, simulatePressure: false, last: true },
};
/**
 * Penna senza pressione: spessore costante, come la penna a sfera di GoodNotes, largo così rispetto alla misura
 * (lo spessore medio di prima). Ricavarlo dalla velocità lo faceva saltare a scatti con i campioni irregolari.
 */
const NO_PRESSURE_WIDTH = 0.5;

/** La pressione vera c'è solo se cambia: le penne senza sensore (e il mouse) mandano sempre lo stesso valore. */
const hasPressure = (points: Point[]) => points.some((p) => p[2] !== points[0][2]);

/**
 * Un tocco veloce della Pencil (il puntino della i, un accento, un punto) è più corto di due volte la riga: senza
 * pressione diventava un granello largo quanto la riga, quasi invisibile. Diventa un puntino tondo largo il doppio.
 */
function dot(points: Point[], width: number): number[][] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (Math.max(x1 - x0, y1 - y0) >= 2 * width) return null; // la Pencil si sposta di qualche pixel anche in un tocco
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return Array.from({ length: 16 }, (_, i) => [cx + width * Math.cos((i * Math.PI) / 8), cy + width * Math.sin((i * Math.PI) / 8)]);
}

/** Contorno del tratto (poligono): lo stesso mentre si scrive, sul canvas e nell'export PDF. */
export function outline(tool: Tool, size: number, points: Point[]): number[][] {
  const width = tool === 'pen' && !hasPressure(points) ? size * NO_PRESSURE_WIDTH : size;
  const smooth = smoothPoints(points, Math.min(3, Math.max(0.5, width / 2)));
  if (tool === 'highlighter') return getStroke(smooth, { ...OPTIONS.highlighter, size });
  if (width !== size) return dot(points, width) ?? getStroke(smooth, { ...OPTIONS.pen, thinning: 0, size: width });
  return getStroke(smooth, { ...OPTIONS.pen, size });
}

/**
 * Curva morbida tra i campioni della Pencil (Catmull-Rom centripeta), con un punto ogni `step` circa.
 * Safari ne manda pochi (il "ciao" vero ne ha 60 in tutto): uniti da segmenti dritti, le lettere venivano a spigoli.
 * La curva passa per ogni campione, quindi l'inchiostro resta dove l'ha lasciato la punta.
 */
export function smoothPoints(points: readonly Point[], step: number): Point[] {
  const p = points.filter((q, i) => !i || q[0] !== points[i - 1][0] || q[1] !== points[i - 1][1]);
  if (p.length < 3) return [...p];
  // Agli estremi la curva prosegue dritta: un punto immaginario, allo specchio del vicino.
  const mirror = (a: Point, b: Point): Point => [2 * a[0] - b[0], 2 * a[1] - b[1], a[2]];
  const out: Point[] = [p[0]];
  for (let i = 0; i < p.length - 1; i++) {
    const p1 = p[i], p2 = p[i + 1];
    const p0 = i ? p[i - 1] : mirror(p1, p2), p3 = p[i + 2] ?? mirror(p2, p1);
    const n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 1; k <= n; k++) out.push(catmullRom(p0, p1, p2, p3, k / n));
  }
  return out;
}

/** Punto a `u` (0..1) tra p1 e p2 sulla Catmull-Rom centripeta: niente riccioli dove i campioni sono irregolari. */
function catmullRom(p0: Point, p1: Point, p2: Point, p3: Point, u: number): Point {
  const knot = (a: Point, b: Point) => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
  const t1 = knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
  const t = t1 + (t2 - t1) * u;
  const mix = (a: number[], b: number[], ta: number, tb: number) =>
    [((tb - t) * a[0] + (t - ta) * b[0]) / (tb - ta), ((tb - t) * a[1] + (t - ta) * b[1]) / (tb - ta)];
  const a1 = mix(p0, p1, 0, t1), a2 = mix(p1, p2, t1, t2), a3 = mix(p2, p3, t2, t3);
  const [x, y] = mix(mix(a1, a2, 0, t2), mix(a2, a3, t1, t3), t1, t2);
  return [x, y, p1[2] + (p2[2] - p1[2]) * u];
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
