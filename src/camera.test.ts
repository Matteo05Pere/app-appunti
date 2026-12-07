import { expect, test } from 'vitest';
import { clamp, fitWidth, pinch, recenter, toPage, type Camera } from './camera';

const toScreen = (c: Camera, p: { x: number; y: number }) => ({ x: p.x * c.scale + c.x, y: p.y * c.scale + c.y });

test('fitWidth centra il documento in larghezza e parte dall\'alto', () => {
  const c = fitWidth(595, 1000, 70);
  expect(c.x + (c.x + 595 * c.scale)).toBeCloseTo(1000);
  expect(c.y).toBe(70);
  expect(595 * c.scale).toBeLessThan(1000);
});

const screen = { w: 1000, h: 800, top: 70 };

test('clamp non tocca una vista valida (zoomata, dentro i bordi)', () => {
  const ok: Camera = { x: -200, y: -1000, scale: 3 };
  expect(clamp(ok, 600, 2000, screen)).toEqual(ok);
});

test('alla misura di partenza la pagina è centrata e non scappa di lato', () => {
  const fit = fitWidth(600, 1000, 70);
  expect(clamp({ ...fit, x: fit.x + 300 }, 600, 2000, screen).x).toBeCloseTo(fit.x);
  expect(clamp({ ...fit, x: fit.x - 300 }, 600, 2000, screen).x).toBeCloseTo(fit.x);
  // più piccola non si può: torna alla misura di partenza, centrata
  const small = clamp({ x: 500, y: 300, scale: 0.4 }, 600, 2000, screen);
  expect(small.scale).toBeCloseTo(fit.scale);
  expect(small.x).toBeCloseTo(fit.x);
});

test('sopra si ferma sotto la barra, sotto al fondo dello schermo; il quaderno corto resta in alto', () => {
  const fit = fitWidth(600, 1000, 70);
  expect(clamp({ ...fit, y: 900 }, 600, 2000, screen).y).toBe(70);
  expect(clamp({ ...fit, y: -99999 }, 600, 2000, screen).y).toBeCloseTo(800 - 30 - 2000 * fit.scale);
  expect(clamp({ ...fit, y: -500 }, 600, 300, screen).y).toBe(70);
});

test('zoom al massimo 4 volte la misura di partenza', () => {
  expect(clamp({ x: 0, y: 0, scale: 100 }, 600, 2000, screen).scale).toBeCloseTo(fitWidth(600, 1000, 70).scale * 4);
});

test('allargare le dita raddoppia lo zoom e tiene fermo il punto sotto il centro', () => {
  const c: Camera = { x: 30, y: -20, scale: 1.5 };
  const under = toPage(c, { x: 200, y: 300 });
  const next = pinch(c, { x: 150, y: 300 }, { x: 250, y: 300 }, { x: 100, y: 300 }, { x: 300, y: 300 });
  expect(next.scale).toBeCloseTo(3);
  const p = toScreen(next, under);
  expect(p.x).toBeCloseTo(200);
  expect(p.y).toBeCloseTo(300);
});

test('spostare due dita insieme sposta la pagina senza zoom', () => {
  const c: Camera = { x: 0, y: 0, scale: 2 };
  const next = pinch(c, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 40, y: 25 }, { x: 140, y: 25 });
  expect(next).toEqual({ x: 40, y: 25, scale: 2 });
});

test('allargando oltre il limite lo zoom si ferma, e il punto sotto le dita resta sotto le dita', () => {
  const c: Camera = { x: 30, y: -20, scale: 1.5 };
  const under = toPage(c, { x: 200, y: 300 });
  const next = pinch(c, { x: 150, y: 300 }, { x: 250, y: 300 }, { x: 0, y: 300 }, { x: 400, y: 300 }, { min: 1, max: 2 });
  expect(next.scale).toBe(2);
  const p = toScreen(next, under);
  expect(p.x).toBeCloseTo(200);
  expect(p.y).toBeCloseTo(300);
});

test('due dita sovrapposte non rompono la camera', () => {
  const c: Camera = { x: 0, y: 0, scale: 1 };
  expect(pinch(c, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 5 }, { x: 5, y: 5 }).scale).toBe(1);
});

test('ruotando lo schermo il punto al centro resta al centro', () => {
  const c: Camera = { x: 40, y: -100, scale: 1.7 };
  const middle = toPage(c, { x: 384, y: 512 });
  const p = toScreen(recenter(c, 768, 1024, 1024, 768), middle);
  expect(p.x).toBeCloseTo(512);
  expect(p.y).toBeCloseTo(384);
});
