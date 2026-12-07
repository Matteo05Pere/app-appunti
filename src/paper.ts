import type { Background } from './store';

export const BACKGROUNDS: { value: Background; label: string }[] = [
  { value: 'blank', label: 'Bianco' }, { value: 'lined', label: 'Righe' },
  { value: 'grid', label: 'Quadretti' }, { value: 'dotted', label: 'Puntini' },
];

const MM = 72 / 25.4;
/** Colori della carta: chiara, o scura (grigio antracite con righe chiare). */
export const paperColors = (dark?: boolean) => (dark
  ? { fill: '#2b2b2e', line: '#4a5361', dot: '#6c7686' }
  : { fill: '#ffffff', line: '#c5d8ec', dot: '#9fb2c6' });

/** Linee [x1, y1, x2, y2] e puntini [x, y] dello sfondo, in punti PDF. Li usano sia il canvas sia l'export. */
export function paper(bg: Background, w: number, h: number): { lines: number[][]; dots: number[][] } {
  const lines: number[][] = [];
  const dots: number[][] = [];
  const step = (bg === 'lined' ? 8 : 5) * MM;
  if (bg === 'grid') {
    for (let x = step; x < w; x += step) lines.push([x, 0, x, h]);
    for (let y = step; y < h; y += step) lines.push([0, y, w, y]);
  } else if (bg === 'lined') {
    for (let y = 20 * MM; y < h - 10 * MM; y += step) lines.push([0, y, w, y]);
  } else if (bg === 'dotted') {
    for (let x = step; x < w; x += step) for (let y = step; y < h; y += step) dots.push([x, y]);
  }
  return { lines, dots };
}
