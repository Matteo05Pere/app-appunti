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

/** Lo scarabocchio passa sopra il tratto? I campioni di un gesto veloce sono lontani: si controlla anche tra uno e l'altro. */
export function scribbled(s: Stroke, scribble: readonly Point[], r: number): boolean {
  for (let i = 0; i < scribble.length; i++) {
    const [x, y] = scribble[i];
    const [px, py] = scribble[Math.max(0, i - 1)];
    const n = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / 2));
    for (let k = 1; k <= n; k++) if (touches(s, { x: px + ((x - px) * k) / n, y: py + ((y - py) * k) / n }, r)) return true;
  }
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

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Scarabocchio per cancellare: almeno 4 inversioni avanti e indietro, con passate quasi dritte.
 * Un cerchio (o un'ellisse) ripassato attorno a una parola non lo è: gira sempre dallo stesso lato,
 * mentre nello zig-zag le curve a destra e a sinistra si compensano.
 */
export function isScribble(points: readonly Point[]): boolean {
  const n = points.length;
  if (n < 8) return false;
  // Asse principale del movimento (componenti principali): lungo questo si conta l'avanti e indietro.
  let mx = 0, my = 0;
  for (const [x, y] of points) { mx += x; my += y; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of points) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
  const th = Math.atan2(2 * sxy, sxx - syy) / 2;
  const t = points.map(([x, y]) => (x - mx) * Math.cos(th) + (y - my) * Math.sin(th));
  let lo = Infinity, hi = -Infinity;
  for (const v of t) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (hi - lo < 6) return false;

  // Inversioni con isteresi: contano solo i ritorni di almeno un terzo dell'ampiezza.
  const amp = 0.35 * (hi - lo);
  const knots = [0];
  let dir = 0, ext = 0;
  for (let i = 1; i < n; i++) {
    if (dir === 0) {
      if (Math.abs(t[i] - t[0]) >= amp) { dir = Math.sign(t[i] - t[0]); ext = i; }
    } else if ((t[i] - t[ext]) * dir > 0) {
      ext = i;
    } else if ((t[ext] - t[i]) * dir >= amp) {
      knots.push(ext);
      dir = -dir;
      ext = i;
    }
  }
  knots.push(n - 1);
  if (knots.length < 6) return false;

  // Le passate interne (non la prima e l'ultima, spesso a metà) devono essere quasi dritte.
  let straight = 0;
  for (let k = 1; k < knots.length - 2; k++) {
    let len = 0;
    for (let i = knots[k] + 1; i <= knots[k + 1]; i++) len += dist(points[i - 1], points[i]);
    if (dist(points[knots[k]], points[knots[k + 1]]) >= 0.75 * len) straight++;
  }
  if (straight < 0.75 * (knots.length - 3)) return false;

  let turning = 0;
  let prev: [number, number] | null = null;
  let last = points[0];
  for (const p of points) {
    const dx = p[0] - last[0], dy = p[1] - last[1];
    if (Math.hypot(dx, dy) < 1.5) continue;
    if (prev) turning += Math.atan2(prev[0] * dy - prev[1] * dx, prev[0] * dx + prev[1] * dy);
    prev = [dx, dy];
    last = p;
  }
  return Math.abs(turning) < (300 * Math.PI) / 180;
}
