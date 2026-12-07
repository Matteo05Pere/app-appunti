import { expect, test } from 'vitest';
import { PAGE_GAP, inPolygon, lassoed, layout, pageAt, touches, transform } from './geometry';
import type { PageRec, Stroke } from './store';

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
