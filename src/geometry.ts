import type { XY } from './camera';
import type { PageRec, Point, Stroke } from './store';

export const PAGE_GAP = 24;

/** Una pagina con la sua posizione nel documento (pagine una sotto l'altra, centrate). */
export interface Placed { page: PageRec; x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }

export function layout(pages: PageRec[]): { placed: Placed[]; w: number; h: number } {
  const w = Math.max(0, ...pages.map((p) => p.w));
  let y = 0;
  const placed = pages.map((page) => {
    const r = { page, x: (w - page.w) / 2, y };
    y += page.h + PAGE_GAP;
    return r;
  });
  return { placed, w, h: Math.max(0, y - PAGE_GAP) };
}

export const pageAt = (placed: Placed[], p: XY) =>
  placed.find((q) => p.x >= q.x && p.x <= q.x + q.page.w && p.y >= q.y && p.y <= q.y + q.page.h);

export function bbox(points: readonly (readonly number[])[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const unionBox = (boxes: Box[]): Box =>
  bbox(boxes.flatMap((b) => [[b.x, b.y], [b.x + b.w, b.y + b.h]]));

export function inPolygon(p: XY, poly: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Il lazo prende un tratto se almeno metà dei suoi punti sta dentro. */
export const lassoed = (s: Stroke, poly: XY[]) =>
  s.points.filter(([x, y]) => inPolygon({ x, y }, poly)).length * 2 >= s.points.length;

function distToSegment(p: XY, a: Point, b: Point) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a[0] + t * dx), p.y - (a[1] + t * dy));
}

const boxes = new WeakMap<Stroke, Box>();
const boxOf = (s: Stroke) => {
  let b = boxes.get(s);
  if (!b) boxes.set(s, (b = bbox(s.points)));
  return b;
};

/** La gomma tocca il tratto? r è il raggio della gomma. */
export function touches(s: Stroke, p: XY, r: number): boolean {
  const reach = r + s.size / 2;
  const b = boxOf(s);
  if (p.x < b.x - reach || p.x > b.x + b.w + reach || p.y < b.y - reach || p.y > b.y + b.h + reach) return false;
  const pts = s.points;
  if (pts.length === 1) return Math.hypot(p.x - pts[0][0], p.y - pts[0][1]) <= reach;
  for (let i = 1; i < pts.length; i++) if (distToSegment(p, pts[i - 1], pts[i]) <= reach) return true;
  return false;
}

/** Sposta di (dx, dy) e scala di k attorno a `origin`; lo spessore scala con il tratto. */
export function transform(s: Stroke, dx: number, dy: number, k: number, origin: XY): Stroke {
  const pt = ([x, y, p]: Point): Point =>
    [round(origin.x + (x - origin.x) * k + dx), round(origin.y + (y - origin.y) * k + dy), p];
  return { ...s, size: s.size * k, points: s.points.map(pt) };
}

/** Due decimali di punto (meno di un centesimo di mm): dati più piccoli, nessuna differenza visibile. */
export const round = (v: number) => Math.round(v * 100) / 100;
