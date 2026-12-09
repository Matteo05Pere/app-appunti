import { expect, test } from 'vitest';
import { PAGE_GAP, bbox, cutStroke, erasedByScribble, inPolygon, isScribble, lassoed, layout, pageAt, scribbled, touches, transform } from './geometry';
import type { PageRec, Point, Stroke } from './store';
import ciao from './fixtures/scarabocchio-ciao.json';

const page = (id: string, w: number, h: number): PageRec => ({ id, notebookId: 'n', index: 0, w, h });
const stroke = (points: [number, number][], size = 2): Stroke =>
  ({ id: 1, pageId: 'a', tool: 'pen', color: '#000', size, points: points.map(([x, y]) => [x, y, 0.5]) });

test('le pagine stanno una sotto l\'altra, centrate sulla più larga', () => {
  const { placed, w, h } = layout([page('a', 595, 842), page('b', 842, 595)]);
  expect(w).toBe(842);
  expect(h).toBe(842 + PAGE_GAP + 595);
  expect(placed.map(({ x, y }) => [x, y])).toEqual([[(842 - 595) / 2, 0], [0, 842 + PAGE_GAP]]);
  expect(pageAt(placed, { x: 400, y: 900 })?.page.id).toBe('b');
  expect(pageAt(placed, { x: 400, y: 850 })).toBeUndefined(); // nello spazio tra le pagine
  expect(pageAt(placed, { x: 10, y: 10 })).toBeUndefined(); // a lato della pagina stretta
});

test('punto nel poligono', () => {
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  expect(inPolygon({ x: 5, y: 5 }, square)).toBe(true);
  expect(inPolygon({ x: 15, y: 5 }, square)).toBe(false);
});

test('il lazo prende i tratti con almeno metà dei punti dentro', () => {
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  expect(lassoed(stroke([[1, 1], [2, 2], [20, 20]]), square)).toBe(true);
  expect(lassoed(stroke([[1, 1], [20, 20], [30, 30]]), square)).toBe(false);
});

test('la gomma tocca il tratto anche tra due punti, tenendo conto dello spessore', () => {
  const s = stroke([[0, 0], [100, 0]], 4);
  expect(touches(s, { x: 50, y: 5 }, 3)).toBe(true); // 5 <= 3 + 2
  expect(touches(s, { x: 50, y: 6 }, 3)).toBe(false);
  expect(touches(s, { x: 104, y: 0 }, 3)).toBe(true);
  expect(touches(stroke([[10, 10]]), { x: 12, y: 10 }, 1)).toBe(true); // un punto solo
});

test('sposta e scala attorno all\'origine, spessore compreso', () => {
  const s = stroke([[10, 10], [20, 30]], 2);
  const t = transform(s, 5, -5, 2, { x: 10, y: 10 });
  expect(t.points).toEqual([[15, 5, 0.5], [35, 45, 0.5]]);
  expect(t.size).toBe(4);
  expect(t.id).toBe(s.id);
  expect(s.points[0]).toEqual([10, 10, 0.5]); // l'originale non cambia: serve per annullare
});

// ---------- scarabocchio ----------
const sample = (f: (u: number) => [number, number], steps = 400): [number, number, number][] =>
  Array.from({ length: steps + 1 }, (_, i) => [...f(i / steps), 0.5] as [number, number, number]);
/** Zig-zag di `passes` passate larghe `w`, che scende piano e ha gli angoli un po' arrotondati come a mano. */
const zigzag = (passes: number, w = 80, angle = 0) => sample((u) => {
  const s = u * passes;
  const k = Math.floor(s), f = s - k;
  const eased = f < 0.1 ? f * f * 5 : f > 0.9 ? 1 - (1 - f) * (1 - f) * 5 : f; // rallenta vicino agli angoli
  const x = (k % 2 ? 1 - eased : eased) * w, y = s * 3;
  return [100 + x * Math.cos(angle) - y * Math.sin(angle), 100 + x * Math.sin(angle) + y * Math.cos(angle)];
});
const loops = (n: number, rx: number, ry: number) =>
  sample((u) => [100 + rx * Math.cos(u * n * 2 * Math.PI), 100 + ry * Math.sin(u * n * 2 * Math.PI) + u * 4]);

test('scarabocchio: lo zig-zag avanti e indietro sì, in ogni direzione', () => {
  expect(isScribble(zigzag(7))).toBe(true);
  expect(isScribble(zigzag(7, 60, Math.PI / 2))).toBe(true); // in verticale
  expect(isScribble(zigzag(8, 70, Math.PI / 5))).toBe(true); // in diagonale
});

test('scarabocchio come lo fa una mano veloce: riccioli alle estremità, spirale stretta, poche passate', () => {
  // zig-zag con un ricciolo a ogni inversione (la mano gira sempre dallo stesso lato)
  expect(isScribble(sample((u) => {
    const s = u * 6;
    return [100 + 40 - 40 * Math.cos(Math.PI * s) + 6 * Math.cos(2 * Math.PI * s), 100 + s * 5 + 6 * Math.sin(2 * Math.PI * s)];
  }))).toBe(true);
  expect(isScribble(loops(3, 50, 4))).toBe(true); // avanti e indietro sulla stessa riga: una spirale schiacciata
  expect(isScribble(zigzag(4))).toBe(true); // solo 4 passate
});

/** Su e giù alto `h` mentre si avanza di `w` lungo la parola: lo scarabocchio più comune sopra una parola. */
const across = (passes: number, h: number, w: number) => sample((u) => {
  const s = u * passes, k = Math.floor(s), f = s - k;
  return [100 + u * w, 100 + (k % 2 ? 1 - f : f) * h];
});

test('scarabocchio su e giù lungo una parola larga (prima non veniva riconosciuto)', () => {
  expect(isScribble(across(10, 25, 100))).toBe(true);
  expect(isScribble(across(12, 20, 120))).toBe(true);
  expect(isScribble(across(14, 20, 80))).toBe(true);
  expect(isScribble(across(8, 30, 60))).toBe(true);
  expect(isScribble(across(7, 20, 140))).toBe(false); // passate distanti quanto sono alte: una riga di "vvvv"
});

test('lo scarabocchio cancella solo i tratti che copre per almeno metà', () => {
  const scribble = across(10, 25, 100); // copre x 100..200, y 100..125
  expect(erasedByScribble(stroke([[110, 110], [190, 115]]), scribble, 1)).toBe(true); // la parola sotto
  const next = stroke(Array.from({ length: 22 }, (_, i): [number, number] => [195 + i * 5, 112]));
  expect(erasedByScribble(next, scribble, 1)).toBe(false); // la parola accanto, sfiorata
  expect(erasedByScribble(stroke([[110, 200], [190, 200]]), scribble, 1)).toBe(false); // la riga sotto, non toccata
});

test('scarabocchio vero, fatto con la Pencil sull\'iPad sopra "ciao": cancella tutta la parola', () => {
  const scribble = ciao.scribble as Point[];
  const words = ciao.words.map((points) => ({ ...stroke([], 3), points: points as Point[] }));
  expect(isScribble(scribble)).toBe(true);
  expect(words.filter((s) => erasedByScribble(s, scribble, 1.5))).toHaveLength(6);
});

/** Su e giù veloce sopra la parola vera "ciao": poche passate, alte come le lettere, rallentando in cima e in fondo. */
function quickUpDown(passes: number, h: number): Point[] {
  const b = bbox(ciao.words.flat() as Point[]), steps = passes * 14;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const u = i / steps, s = u * passes, k = Math.floor(s), e = (1 - Math.cos(Math.PI * (s - k))) / 2;
    return [b.x - 4 + u * (b.w + 8), b.y + (b.h - h) / 2 + (k % 2 ? 1 - e : e) * h, 0.12] as Point;
  });
}

test('scarabocchio su e giù veloce con poche passate sopra una parola appena scritta: la cancella', () => {
  const words = ciao.words.map((points) => ({ ...stroke([], 3), points: points as Point[] }));
  for (const [passes, h] of [[4, 20], [4, 25], [5, 15], [5, 20], [6, 15]]) {
    const scribble = quickUpDown(passes, h);
    expect(isScribble(scribble), `${passes} passate alte ${h}`).toBe(true);
    expect(words.filter((s) => erasedByScribble(s, scribble, 1.5)).length, `${passes} passate alte ${h}`).toBeGreaterThanOrEqual(5);
  }
});

test('scarabocchio: cerchiare una parola, scrivere, tirare una riga no', () => {
  expect(isScribble(loops(3, 40, 40))).toBe(false); // cerchio ripassato 3 volte
  expect(isScribble(loops(3, 60, 15))).toBe(false); // ellisse schiacciata attorno a una parola
  expect(isScribble(loops(1.2, 100, 15))).toBe(false); // un giro (e un pezzo) attorno a una parola lunga
  expect(isScribble(zigzag(3))).toBe(false); // solo due inversioni: una "N", non uno scarabocchio
  expect(isScribble(sample((u) => [100 + u * 200, 100 + u * 5]))).toBe(false); // riga
});

test('"wwww" e "mmmm" scritte accanto o sotto una parola: restano inchiostro, la parola resta', () => {
  const words = ciao.words.map((points) => ({ ...stroke([], 3), points: points as Point[] }));
  const b = bbox(ciao.words.flat() as Point[]);
  const erases = (s: Point[]) => (isScribble(s) ? words.filter((w) => erasedByScribble(w, s, 1.5)).length : 0);
  const at = (s: Point[], x: number, y: number) => s.map(([px, py, p]) => [px - 100 + x, py - 100 + y, p] as Point);
  const wwww = across(10, 20, 140);
  // "mmmm" in corsivo: va sempre avanti, torna indietro solo di poco
  const mmmm = sample((u) => [100 + u * 200 - Math.sin(u * 8 * Math.PI) * 6, 120 + Math.abs(Math.sin(u * 8 * Math.PI)) * -20]);
  for (const s of [wwww, mmmm]) {
    expect(erases(at(s, b.x + b.w + 6, b.y))).toBe(0); // di seguito sulla stessa riga
    expect(erases(at(s, b.x, b.y + b.h + 4))).toBe(0); // sulla riga sotto
  }
});

test('scarabocchio veloce: tocca il tratto anche se nessun campione ci cade sopra', () => {
  const thin = stroke([[50, 0], [50, 100]], 1);
  expect(scribbled(thin, [[0, 50, 0.5], [100, 50, 0.5]], 0.5)).toBe(true); // passa in mezzo a due campioni lontani
  expect(scribbled(thin, [[0, 150, 0.5], [100, 150, 0.5]], 0.5)).toBe(false);
});

test('gomma parziale: taglia il tratto in due dove passa, anche tra due campioni lontani', () => {
  let id = 100;
  const pieces = cutStroke(stroke([[0, 0], [100, 0]], 2), { x: 50, y: 0 }, 5, () => id++)!;
  expect(pieces).toHaveLength(2);
  expect(pieces.map((s) => s.id)).toEqual([100, 101]);
  expect(pieces[0].points[0]).toEqual([0, 0, 0.5]);
  expect(Math.max(...pieces[0].points.map(([x]) => x))).toBeLessThanOrEqual(44); // 50 - (5 + 1)
  expect(Math.min(...pieces[1].points.map(([x]) => x))).toBeGreaterThanOrEqual(56);
  expect(pieces[1].points.at(-1)).toEqual([100, 0, 0.5]);
  expect(cutStroke(stroke([[0, 0], [100, 0]], 2), { x: 50, y: 20 }, 5, () => id++)).toBeNull(); // non lo tocca
  expect(cutStroke(stroke([[0, 0], [100, 0]], 2), { x: 98, y: 0 }, 5, () => id++)).toHaveLength(1); // solo la punta
  expect(cutStroke(stroke([[10, 10]]), { x: 10, y: 10 }, 5, () => id++)).toEqual([]); // un puntino sparisce
});
