import { getStroke } from 'perfect-freehand';
import type { Camera } from './camera';
import type { Point, Stroke } from './store';

/** A4 in punti PDF, così l'export PDF userà le stesse coordinate. */
export const A4 = { w: 595, h: 842 };
const GRID = (72 / 25.4) * 5; // quadretto da 5 mm

const FREEHAND = { thinning: 0.6, smoothing: 0.5, streamline: 0.5, simulatePressure: false };

function strokePath(points: Point[], size: number, last: boolean): Path2D {
  const path = new Path2D();
  getStroke(points, { ...FREEHAND, size, last }).forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
  path.closePath();
  return path;
}

const paths = new WeakMap<Stroke, Path2D>();
function pathOf(s: Stroke) {
  let p = paths.get(s);
  if (!p) paths.set(s, (p = strokePath(s.points, s.size, true)));
  return p;
}

export function resize(ctx: CanvasRenderingContext2D) {
  const c = ctx.canvas;
  c.width = Math.round(c.clientWidth * devicePixelRatio);
  c.height = Math.round(c.clientHeight * devicePixelRatio);
}

/** Passa alle coordinate della pagina, ritagliando sul foglio. */
function enterPage(ctx: CanvasRenderingContext2D, cam: Camera) {
  const d = devicePixelRatio;
  ctx.setTransform(d * cam.scale, 0, 0, d * cam.scale, d * cam.x, d * cam.y);
  ctx.beginPath();
  ctx.rect(0, 0, A4.w, A4.h);
  ctx.clip();
}

function clear(ctx: CanvasRenderingContext2D, background?: string) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (!background) return ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

export function drawPage(ctx: CanvasRenderingContext2D, cam: Camera, strokes: Stroke[]) {
  ctx.save();
  clear(ctx, '#d6d6db');
  enterPage(ctx, cam);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, A4.w, A4.h);
  ctx.beginPath();
  for (let x = GRID; x < A4.w; x += GRID) { ctx.moveTo(x, 0); ctx.lineTo(x, A4.h); }
  for (let y = GRID; y < A4.h; y += GRID) { ctx.moveTo(0, y); ctx.lineTo(A4.w, y); }
  ctx.strokeStyle = '#c5d8ec';
  ctx.lineWidth = 0.4;
  ctx.stroke();
  for (const s of strokes) { ctx.fillStyle = s.color; ctx.fill(pathOf(s)); }
  ctx.restore();
}

/** Aggiunge un tratto finito senza ridisegnare la pagina. */
export function drawStroke(ctx: CanvasRenderingContext2D, cam: Camera, s: Stroke) {
  ctx.save();
  enterPage(ctx, cam);
  ctx.fillStyle = s.color;
  ctx.fill(pathOf(s));
  ctx.restore();
}

export function drawLive(ctx: CanvasRenderingContext2D, cam: Camera, points: Point[], size: number, color: string) {
  ctx.save();
  clear(ctx);
  enterPage(ctx, cam);
  if (points.length) { ctx.fillStyle = color; ctx.fill(strokePath(points, size, false)); }
  ctx.restore();
}
