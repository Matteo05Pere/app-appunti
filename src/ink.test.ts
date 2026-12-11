import { expect, test } from 'vitest';
import { outline, smoothPoints, svgPath } from './ink';
import type { Point } from './store';

const curve = (pressure: (i: number) => number): Point[] =>
  Array.from({ length: 30 }, (_, i) => [i * 3, Math.sin(i / 4) * 20, pressure(i)]);

test('penna senza pressione (sempre lo stesso valore): spessore costante, metà della misura, qualunque sia quel valore', () => {
  const o = outline('pen', 4, curve(() => 0.12));
  expect(o).toEqual(outline('pen', 4, curve(() => 0.9)));
  // larghezza = area del contorno / lunghezza del tratto
  let area = 0, len = 0;
  o.forEach(([x1, y1], i) => { const [x2, y2] = o[(i + 1) % o.length]; area += x1 * y2 - x2 * y1; });
  const c = curve(() => 0.5);
  for (let i = 1; i < c.length; i++) len += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]);
  expect(Math.abs(area / 2) / len).toBeCloseTo(2, 0);
});

test('curva morbida tra pochi campioni: un cerchio fatto di 8 punti torna rotondo, e passa per ogni campione', () => {
  const r = 20, samples: Point[] = Array.from({ length: 9 }, (_, i) => [r * Math.cos((i * Math.PI) / 4), r * Math.sin((i * Math.PI) / 4), 0.5]);
  const smooth = smoothPoints(samples, 0.5);
  for (const s of samples) expect(smooth.some(([x, y]) => Math.hypot(x - s[0], y - s[1]) < 1e-9)).toBe(true);
  // Con i segmenti dritti, a metà tra due campioni si è dentro il cerchio di quasi l'8%; la curva resta entro l'1%.
  // (Il primo e l'ultimo tratto non contano: lì la curva non sa come prosegue il cerchio e va dritta.)
  const perSegment = Math.ceil((2 * r * Math.sin(Math.PI / 8)) / 0.5);
  const worst = Math.max(...smooth.slice(perSegment + 1, -perSegment).map(([x, y]) => Math.abs(Math.hypot(x, y) - r) / r));
  expect(worst).toBeLessThan(0.01);
});

test('curva morbida: i doppioni della Pencil non fanno riccioli, e un puntino resta un puntino', () => {
  expect(smoothPoints([[0, 0, 0.5], [0, 0, 0.5], [5, 0, 0.5], [5, 0, 0.5], [10, 0, 0.5]], 1).every(([, y]) => Math.abs(y) < 1e-9)).toBe(true);
  expect(smoothPoints([[3, 3, 0.5]], 1)).toEqual([[3, 3, 0.5]]);
});

test('penna con la pressione vera: lo spessore la segue', () => {
  expect(outline('pen', 3, curve((i) => 0.2 + i / 60))).not.toEqual(outline('pen', 3, curve((i) => 0.9 - i / 60)));
});

test('il contorno passa per i punti medi con curve, non con segmenti dritti', () => {
  expect(svgPath([[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(
    'M5.00 0.00Q10.00 0.00 10.00 5.00Q10.00 10.00 5.00 10.00Q0.00 10.00 0.00 5.00Q0.00 0.00 5.00 0.00Z');
});
