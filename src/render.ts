import type { Camera, XY } from './camera';
import type { Box, Placed } from './geometry';
import { alphaOf, inkColor, outline, paintOrder, strokeOutline } from './ink';
import { paper, paperColors } from './paper';
import type { Background, PageRec, Point, Stroke, Tool } from './store';

const DESK = '#d6d6db';

const toPath = (poly: number[][]) => {
  const path = new Path2D();
  poly.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
  path.closePath();
  return path;
};
const paths = new WeakMap<Stroke, Path2D>();
function pathOf(s: Stroke) {
  let p = paths.get(s);
  if (!p) paths.set(s, (p = toPath(strokeOutline(s))));
  return p;
}

function fillStroke(ctx: CanvasRenderingContext2D, s: Stroke, dark: boolean) {
  ctx.globalAlpha = alphaOf(s.tool);
  ctx.fillStyle = inkColor(s.color, dark);
  ctx.fill(pathOf(s));
}

/** Carta scura solo sulle pagine bianche: le slide PDF hanno i loro colori. */
const darkOn = (page: PageRec, dark?: boolean) => !!dark && !page.pdf;

export function resize(ctx: CanvasRenderingContext2D) {
  const c = ctx.canvas;
  c.width = Math.round(c.clientWidth * devicePixelRatio);
  c.height = Math.round(c.clientHeight * devicePixelRatio);
}

/** Passa alle coordinate della pagina q (punti PDF, origine in alto a sinistra). */
function enterPage(ctx: CanvasRenderingContext2D, cam: Camera, q: Placed) {
  const d = devicePixelRatio;
  ctx.setTransform(d * cam.scale, 0, 0, d * cam.scale, d * (cam.x + q.x * cam.scale), d * (cam.y + q.y * cam.scale));
}

const visible = (q: Placed, view: Box) =>
  q.y < view.y + view.h && q.y + q.page.h > view.y && q.x < view.x + view.w && q.x + q.page.w > view.x;

export interface PageLayer {
  placed: Placed[];
  /** Zona del documento inquadrata dallo schermo. */
  view: Box;
  background: Background;
  dark?: boolean;
  strokesOf: (pageId: string) => Stroke[];
  /** Tratti da non disegnare qui (gomma in corso, selezione del lazo: stanno sul canvas live). */
  hidden: Set<number>;
  pdfImage: (page: PageRec) => CanvasImageSource | undefined;
}

export function drawPages(ctx: CanvasRenderingContext2D, cam: Camera, layer: PageLayer) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = DESK;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (const q of layer.placed) {
    if (!visible(q, layer.view)) continue;
    const { w, h } = q.page;
    const dark = darkOn(q.page, layer.dark);
    ctx.save();
    enterPage(ctx, cam, q);
    ctx.fillStyle = '#0000001a';
    ctx.fillRect(1, 2, w, h);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.fillStyle = paperColors(dark).fill;
    ctx.fillRect(0, 0, w, h);
    const img = q.page.pdf && layer.pdfImage(q.page);
    if (img) ctx.drawImage(img, 0, 0, w, h);
    else if (!q.page.pdf) drawPaper(ctx, layer.background, dark, w, h);
    for (const s of paintOrder(layer.strokesOf(q.page.id))) if (!layer.hidden.has(s.id)) fillStroke(ctx, s, dark);
    ctx.restore();
  }
}

function drawPaper(ctx: CanvasRenderingContext2D, bg: Background, dark: boolean, w: number, h: number) {
  const { lines, dots } = paper(bg, w, h);
  const colors = paperColors(dark);
  ctx.beginPath();
  for (const [x1, y1, x2, y2] of lines) { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 0.4;
  ctx.stroke();
  ctx.fillStyle = colors.dot;
  for (const [x, y] of dots) ctx.fillRect(x - 0.5, y - 0.5, 1, 1);
}

export interface Live {
  dark?: boolean;
  ink?: { q: Placed; tool: Tool; color: string; size: number; points: Point[] };
  lasso?: { q: Placed; poly: XY[] };
  selection?: { q: Placed; strokes: Stroke[]; box: Box; dx: number; dy: number; k: number };
  eraser?: { at: XY; r: number };
  /** Pezzi rimasti dei tratti tagliati dalla gomma parziale (gli originali sono nascosti sul canvas della pagina). */
  pieces?: { q: Placed; strokes: Stroke[] }[];
}

export function drawLive(ctx: CanvasRenderingContext2D, cam: Camera, live: Live) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const { ink, lasso, selection, eraser, pieces } = live;
  for (const { q, strokes } of pieces ?? []) {
    ctx.save();
    enterPage(ctx, cam, q);
    clipPage(ctx, q.page);
    for (const s of paintOrder(strokes)) fillStroke(ctx, s, darkOn(q.page, live.dark));
    ctx.restore();
  }
  if (ink) {
    ctx.save();
    enterPage(ctx, cam, ink.q);
    clipPage(ctx, ink.q.page);
    ctx.globalAlpha = alphaOf(ink.tool);
    ctx.fillStyle = inkColor(ink.color, darkOn(ink.q.page, live.dark));
    ctx.fill(toPath(outline(ink.tool, ink.size, ink.points, false)));
    ctx.restore();
  }
  if (lasso) {
    ctx.save();
    enterPage(ctx, cam, lasso.q);
    ctx.beginPath();
    lasso.poly.forEach(({ x, y }, i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    dashed(ctx, cam);
    ctx.restore();
  }
  if (selection) {
    const { q, box, dx, dy, k } = selection;
    ctx.save();
    enterPage(ctx, cam, q);
    clipPage(ctx, q.page);
    // Durante il trascinamento si sposta solo l'immagine dei tratti; i punti cambiano al rilascio.
    ctx.translate(box.x + dx, box.y + dy);
    ctx.scale(k, k);
    ctx.translate(-box.x, -box.y);
    for (const s of paintOrder(selection.strokes)) fillStroke(ctx, s, darkOn(q.page, live.dark));
    ctx.restore();
    ctx.save();
    enterPage(ctx, cam, q);
    const b = selectionBox(selection);
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    dashed(ctx, cam);
    ctx.beginPath();
    ctx.arc(b.x + b.w, b.y + b.h, HANDLE_RADIUS / cam.scale, 0, Math.PI * 2);
    ctx.fillStyle = '#0a84ff';
    ctx.fill();
    ctx.restore();
  }
  if (eraser) {
    const d = devicePixelRatio;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.beginPath();
    ctx.arc(eraser.at.x, eraser.at.y, eraser.r, 0, Math.PI * 2);
    ctx.strokeStyle = '#0009';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

/** Raggio sullo schermo della maniglia per ridimensionare la selezione. */
export const HANDLE_RADIUS = 9;
const SELECTION_PAD = 6;

/** Rettangolo della selezione in coordinate della pagina, già spostato e scalato. */
export function selectionBox(sel: { box: Box; dx: number; dy: number; k: number }): Box {
  const { box, dx, dy, k } = sel;
  return { x: box.x + dx - SELECTION_PAD, y: box.y + dy - SELECTION_PAD, w: box.w * k + 2 * SELECTION_PAD, h: box.h * k + 2 * SELECTION_PAD };
}

function clipPage(ctx: CanvasRenderingContext2D, page: PageRec) {
  ctx.beginPath();
  ctx.rect(0, 0, page.w, page.h);
  ctx.clip();
}

function dashed(ctx: CanvasRenderingContext2D, cam: Camera) {
  ctx.lineWidth = 1.5 / cam.scale;
  ctx.setLineDash([6 / cam.scale, 4 / cam.scale]);
  ctx.strokeStyle = '#0a84ff';
  ctx.stroke();
}
