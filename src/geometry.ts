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

/** Rettangolo dei punti del tratto (senza lo spessore), calcolato una volta sola. */
const boxes = new WeakMap<Stroke, Box>();
export const boxOf = (s: Stroke) => {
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

/**
 * I tratti che lo scarabocchio cancella: quelli che ci stanno sotto per almeno metà e su cui passa sopra (una "mmm"
 * scritta che sfiora la parola accanto non la cancella). Se ce n'è almeno uno, lo scarabocchio è davvero sopra la
 * scritta, e se ne vanno anche i tratti che ci stanno sotto (quasi) tutti senza che nessuna passata li tocchi,
 * come l'asta e il puntino della "i" tra due passate. Una "M" scritta vicino a una lettera senza toccarla, no.
 */
export function erasedByScribble(strokes: readonly Stroke[], scribble: readonly Point[], r: number): Stroke[] {
  const b = bbox(scribble);
  const under = strokes.map((s) => {
    const m = r + s.size / 2;
    return s.points.filter(([x, y]) => x >= b.x - m && x <= b.x + b.w + m && y >= b.y - m && y <= b.y + b.h + m).length / s.points.length;
  });
  const crossed = strokes.filter((s, i) => under[i] >= 0.5 && scribbled(s, scribble, r));
  return crossed.length ? strokes.filter((s, i) => crossed.includes(s) || under[i] >= 0.75) : [];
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

/**
 * Gomma parziale: toglie dal tratto la parte sotto la gomma (cerchio di raggio r in p) e restituisce i pezzi che restano,
 * con id nuovi; null se non tocca niente. Tra due campioni lontani si aggiungono punti, se no la gomma passerebbe in mezzo.
 */
export function cutStroke(s: Stroke, p: XY, r: number, newId: () => number): Stroke[] | null {
  if (!touches(s, p, r)) return null;
  const reach = r + s.size / 2, step = Math.max(0.5, r / 2);
  const runs: Point[][] = [[]];
  let cut = false;
  const keep = (pt: Point) => {
    if (Math.hypot(pt[0] - p.x, pt[1] - p.y) > reach) runs.at(-1)!.push(pt);
    else { cut = true; if (runs.at(-1)!.length) runs.push([]); }
  };
  s.points.forEach((b, i) => {
    const a = s.points[i - 1];
    if (a) {
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step);
      for (let k = 1; k < n; k++) keep([round(a[0] + ((b[0] - a[0]) * k) / n), round(a[1] + ((b[1] - a[1]) * k) / n), a[2] + ((b[2] - a[2]) * k) / n]);
    }
    keep(b);
  });
  if (!cut) return null;
  // Un punto solo resterebbe come un puntino sulla pagina.
  return runs.filter((pts) => pts.length > 1).map((points) => ({ ...s, id: newId(), points }));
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
 * Scarabocchio per cancellare: almeno 3 inversioni avanti e indietro, con passate quasi dritte e fitte,
 * cioè vicine tra loro rispetto alla loro lunghezza (anche se la mano fa dei riccioli alle estremità).
 * Le passate possono andare lungo l'asse lungo del gesto (avanti e indietro sulla riga) o lungo quello corto
 * (su e giù mentre si avanza sulla parola): si provano entrambi.
 * Un cerchio o un'ellisse attorno a una parola non lo è: andata e ritorno passano lontani, sopra e sotto la parola.
 */
export function isScribble(points: readonly Point[]): boolean {
  const n = points.length;
  if (n < 8) return false;
  // Assi principali del movimento (componenti principali).
  let mx = 0, my = 0;
  for (const [x, y] of points) { mx += x; my += y; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of points) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
  const th = Math.atan2(2 * sxy, sxx - syy) / 2;
  // Lungo l'asse lungo le passate devono essere molto fitte, se no è un'ellisse schiacciata attorno a una parola;
  // lungo quello corto le metà di un'ellisse non sono dritte, quindi si può essere più larghi: il su e giù veloce
  // sopra una parola fa 4-6 passate distanti quasi quanto sono alte. Sotto 1, perché in un cerchio sono distanti
  // proprio quanto alte. Su una parola lunga le passate stanno anche più distanti che alte: vanno bene se avanzano
  // tutte nello stesso verso. Una "wwww" scritta così resta inchiostro: non copre nessun tratto (vedi erasedByScribble).
  return scribbleAlong(points, mx, my, th, 0.2, 0) || scribbleAlong(points, mx, my, th + Math.PI / 2, 0.9, 6);
}

/**
 * `dense`: distanza tipica tra due passate, al massimo questa frazione della loro lunghezza.
 * `sparse`: fin dove può arrivare quella distanza se ogni passata avanza nello stesso verso.
 */
function scribbleAlong(points: readonly Point[], mx: number, my: number, th: number, dense: number, sparse: number): boolean {
  const n = points.length;
  const cos = Math.cos(th), sin = Math.sin(th);
  const t = points.map(([x, y]) => (x - mx) * cos + (y - my) * sin);
  const across = points.map(([x, y]) => (y - my) * cos - (x - mx) * sin);
  let lo = Infinity, hi = -Infinity;
  for (const v of t) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const range = hi - lo;
  if (range < 6) return false;

  // Inversioni con isteresi: contano solo i ritorni di almeno un terzo dell'ampiezza.
  const amp = 0.35 * range;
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
  if (knots.length < 4) return false;
  // Tre passate sole: contano anche la prima e l'ultima, e devono avanzare tutte nello stesso verso (sotto),
  // se no un'ellisse girata una volta e mezza attorno a una parola sarebbe uno scarabocchio.
  const three = knots.length === 4;

  // Passate interne (non la prima e l'ultima, spesso a metà): quasi dritte, e di ognuna dove passa a metà strada.
  let straight = 0;
  const middles: number[] = [];
  const advances: number[] = []; // di quanto ogni passata si sposta di traverso, da un'inversione all'altra
  for (let k = three ? 0 : 1; k < knots.length - (three ? 1 : 2); k++) {
    const a = knots[k], b = knots[k + 1];
    let len = 0;
    for (let i = a + 1; i <= b; i++) len += dist(points[i - 1], points[i]);
    if (dist(points[a], points[b]) >= 0.6 * len) straight++;
    const half = (t[a] + t[b]) / 2;
    let mid = a;
    for (let i = a; i <= b; i++) if (Math.abs(t[i] - half) < Math.abs(t[mid] - half)) mid = i;
    middles.push(across[mid]);
    advances.push(across[b] - across[a]);
  }
  if (straight < 0.75 * middles.length) return false;
  const gaps = middles.slice(1).map((v, i) => Math.abs(v - middles[i])).sort((a, b) => a - b);
  const gap = gaps[Math.floor(gaps.length / 2)];
  // Girando attorno a una parola le due metà del giro partono e arrivano a metà: non avanzano.
  const way = Math.sign(advances[0]);
  const advancing = advances.every((d) => d * way >= 0.3 * gap);
  if (gap < dense * range) return !three || advancing;
  return gap < sparse * range && advancing;
}

/**
 * Tratto tenuto fermo alla fine: va raddrizzato se è lungo almeno `minLen` e va in una direzione sola, senza tornare
 * indietro, restando vicino alla riga dall'inizio alla fine: al massimo `slack` più il 15% della lunghezza.
 * Anche una riga ondulata, che va su e giù attorno alla riga; non un arco, che sta tutto da una parte.
 * Una "C", una "L", una lettera su cui ci si ferma a pensare restano come sono.
 */
export function nearlyStraight(points: readonly Point[], minLen: number, slack: number): boolean {
  const a = points[0], b = points.at(-1)!;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < minLen) return false;
  const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
  // La punta tenuta ferma trema avanti e indietro di qualche decimo: entro `slack` non conta come tornare indietro.
  let far = 0, side = 0, ahead = -Infinity, back = 0;
  for (const [x, y] of points) {
    const along = (x - a[0]) * ux + (y - a[1]) * uy, across = (y - a[1]) * ux - (x - a[0]) * uy;
    far = Math.max(far, Math.abs(across));
    side += across / points.length;
    ahead = Math.max(ahead, along);
    back = Math.max(back, ahead - along);
  }
  return far <= slack + 0.15 * len && Math.abs(side) <= 0.05 * len && back <= slack + 0.05 * len;
}

/** Entro questi gradi da orizzontale o verticale, la riga diventa perfettamente orizzontale o verticale. */
const SNAP_DEG = 5;

/** Riga dritta da `a` verso `b`, con punti ogni `step` (lo spessore simulato dipende dalla distanza tra i punti). */
export function straightLine(a: XY, b: XY, step: number, pressure: number): Point[] {
  let { x, y } = b;
  const deg = Math.abs(Math.atan2(y - a.y, x - a.x) * 180 / Math.PI) % 90;
  if (deg < SNAP_DEG || deg > 90 - SNAP_DEG) {
    if (Math.abs(x - a.x) >= Math.abs(y - a.y)) y = a.y; else x = a.x;
  }
  const n = Math.max(1, Math.round(Math.hypot(x - a.x, y - a.y) / step));
  return Array.from({ length: n + 1 }, (_, i) => [a.x + ((x - a.x) * i) / n, a.y + ((y - a.y) * i) / n, pressure] as Point);
}
