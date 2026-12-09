import { expect, test } from 'vitest';
import { outline, svgPath } from './ink';
import type { Point } from './store';

const curve = (pressure: (i: number) => number): Point[] =>
  Array.from({ length: 30 }, (_, i) => [i * 3, Math.sin(i / 4) * 20, pressure(i)]);

test('penna senza pressione (sempre lo stesso valore): lo spessore viene dalla velocità, non da quel valore', () => {
  expect(outline('pen', 3, curve(() => 0.12))).toEqual(outline('pen', 3, curve(() => 0.9)));
});

test('penna con la pressione vera: lo spessore la segue', () => {
  expect(outline('pen', 3, curve((i) => 0.2 + i / 60))).not.toEqual(outline('pen', 3, curve((i) => 0.9 - i / 60)));
});

test('il contorno passa per i punti medi con curve, non con segmenti dritti', () => {
  expect(svgPath([[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(
    'M5.00 0.00Q10.00 0.00 10.00 5.00Q10.00 10.00 5.00 10.00Q0.00 10.00 0.00 5.00Q0.00 0.00 5.00 0.00Z');
});
