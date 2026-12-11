import type { Camera, XY } from './camera';
import { boxOf, unionBox, type Box, type Placed } from './geometry';
import { alphaOf, inkColor, outline, paintOrder, strokeOutline, svgPath } from './ink';
import { paper, paperColors } from './paper';
import type { Background, PageRec, Point, Stroke, Tool } from './store';


const toPath = (poly: number[][]) => new Path2D(svgPath(poly));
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
  images: PageImages;
  /** Lo zoom è fermo: le immagini fatte a un'altra scala si rifanno nitide (durante lo zoom si stirano). */
  sharp: boolean;
}

/**
 * Oltre questi pixel l'immagine di una pagina costa troppa memoria (molto zoomata): allora si disegnano
 * direttamente i tratti, solo quelli sullo schermo, che da così vicino sono pochi.
 */
const MAX_IMAGE_PIXELS = 12_000_000;

/**
 * Le pagine visibili già disegnate (carta, PDF, tratti) come immagini alla scala dello schermo.
 * Scorrere e zoomare ricopiano l'immagine, e un tratto nuovo ci si aggiunge sopra: ridisegnare ogni volta
 * tutti i tratti di una pagina piena (~1.400) costa ~70 ms, 4 fotogrammi fermi a ogni lettera.
 */
export class PageImages {
  // `area`: il pezzo della pagina da rifare, se è cambiato solo quello.
  private images = new Map<string, { canvas: HTMLCanvasElement; px: number; fresh: boolean; area?: Box }>();

  /**
   * Il contenuto è cambiato: la pagina (o tutte) si ridisegna la prossima volta che serve. Con `area`, solo quel pezzo:
   * lo scarabocchio che cancella mentre si fa non deve ridisegnare tutta la pagina a ogni parola.
   */
  invalidate(pageId?: string, area?: Box) {
    for (const [id, im] of this.images) {
      if (pageId && id !== pageId) continue;
      if (area && pageId && im.fresh) im.area = im.area ? unionBox([im.area, area]) : area;
      else im.fresh = false;
    }
  }

  /** Tratto di penna appena scritto: si aggiunge sopra l'immagine (se non è aggiornata, la si rifà comunque con lui). */
  add(page: PageRec, s: Stroke, dark?: boolean) {
    const im = this.images.get(page.id);
    if (!im?.fresh) return;
    const ctx = im.canvas.getContext('2d')!;
    ctx.setTransform(im.px, 0, 0, im.px, 0, 0);
    fillStroke(ctx, s, darkOn(page, dark));
  }

  /** L'immagine aggiornata della pagina, o undefined se a questa scala sarebbe troppo grande. */
  get(page: PageRec, px: number, sharp: boolean, draw: (ctx: CanvasRenderingContext2D, only?: Box) => void): HTMLCanvasElement | undefined {
    if (page.w * px * page.h * px > MAX_IMAGE_PIXELS) { this.drop(page.id); return undefined; }
    let im = this.images.get(page.id);
    if (im && im.fresh && (im.px === px || !sharp)) {
      if (im.area) {
        // Su pixel interi dell'immagine: sui bordi del pezzo rifatto non restano aloni.
        const a = im.area, k = im.px, x = Math.floor(a.x * k) / k, y = Math.floor(a.y * k) / k;
        const only = { x, y, w: Math.ceil((a.x + a.w) * k) / k - x, h: Math.ceil((a.y + a.h) * k) / k - y };
        const ctx = im.canvas.getContext('2d')!;
        ctx.save();
        ctx.setTransform(k, 0, 0, k, 0, 0);
        ctx.beginPath();
        ctx.rect(only.x, only.y, only.w, only.h);
        ctx.clip();
        draw(ctx, only);
        ctx.restore();
        im.area = undefined;
      }
      return im.canvas;
    }
    if (im) im.area = undefined;
    if (!im) this.images.set(page.id, (im = { canvas: document.createElement('canvas'), px, fresh: false }));
    im.canvas.width = Math.ceil(page.w * px);
    im.canvas.height = Math.ceil(page.h * px);
    const ctx = im.canvas.getContext('2d')!;
    ctx.setTransform(px, 0, 0, px, 0, 0);
    draw(ctx);
    im.px = px;
    im.fresh = true;
    return im.canvas;
  }

  /** Tiene solo le immagini delle pagine in vista: le altre occupano memoria e basta. */
  keep(pageIds: Set<string>) {
    for (const id of this.images.keys()) if (!pageIds.has(id)) this.drop(id);
  }

  private drop(id: string) {
    const im = this.images.get(id);
    if (!im) return;
    im.canvas.width = im.canvas.height = 0; // Safari libera la memoria del canvas solo così
    this.images.delete(id);
  }
}

export function drawPages(ctx: CanvasRenderingContext2D, cam: Camera, layer: PageLayer) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height); // il piano di lavoro è lo sfondo CSS (--desk)
  const shown = new Set<string>();
  for (const q of layer.placed) {
    if (!visible(q, layer.view)) continue;
    shown.add(q.page.id);
    const { w, h } = q.page;
    ctx.save();
    enterPage(ctx, cam, q);
    ctx.fillStyle = '#0000001a';
    ctx.fillRect(1, 2, w, h);
    const px = cam.scale * devicePixelRatio;
    const image = layer.images.get(q.page, px, layer.sharp, (c, only) => drawPage(c, q.page, layer, only));
    if (image && image.width === Math.ceil(w * px)) {
      // Alla stessa scala: copia pixel per pixel, su pixel interi (nitida, e la copia più veloce).
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(image, Math.round(devicePixelRatio * (cam.x + q.x * cam.scale)), Math.round(devicePixelRatio * (cam.y + q.y * cam.scale)));
    } else if (image) ctx.drawImage(image, 0, 0, w, h); // durante lo zoom: stirata, poi si rifà nitida
    else {
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.clip();
      drawPage(ctx, q.page, layer, { x: layer.view.x - q.x, y: layer.view.y - q.y, w: layer.view.w, h: layer.view.h });
    }
    ctx.restore();
  }
  layer.images.keep(shown);
}

/**
 * Tratto di penna appena scritto: si aggiunge sopra, sullo schermo e nell'immagine della pagina, senza ridisegnare
 * nient'altro. Falso per l'evidenziatore, che va sotto la penna: allora la pagina va ridisegnata.
 */
export function drawNewStroke(ctx: CanvasRenderingContext2D, cam: Camera, q: Placed, s: Stroke, dark: boolean | undefined, images: PageImages) {
  if (s.tool === 'highlighter') return false;
  images.add(q.page, s, dark);
  ctx.save();
  enterPage(ctx, cam, q);
  ctx.beginPath();
  ctx.rect(0, 0, q.page.w, q.page.h);
  ctx.clip();
  fillStroke(ctx, s, darkOn(q.page, dark));
  ctx.restore();
  return true;
}

/** Carta, PDF e tratti della pagina, in coordinate della pagina; con `only`, solo i tratti che cadono lì dentro. */
function drawPage(ctx: CanvasRenderingContext2D, page: PageRec, layer: PageLayer, only?: Box) {
  const { w, h } = page;
  const dark = darkOn(page, layer.dark);
  ctx.fillStyle = paperColors(dark).fill;
  ctx.fillRect(0, 0, w, h);
  const img = page.pdf && layer.pdfImage(page);
  if (img) ctx.drawImage(img, 0, 0, w, h);
  else if (!page.pdf) drawPaper(ctx, layer.background, dark, w, h);
  for (const s of paintOrder(layer.strokesOf(page.id))) {
    if (layer.hidden.has(s.id)) continue;
    if (only) {
      const b = boxOf(s), m = s.size;
      if (b.x - m > only.x + only.w || b.x + b.w + m < only.x || b.y - m > only.y + only.h || b.y + b.h + m < only.y) continue;
    }
    fillStroke(ctx, s, dark);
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
  ink?: { q: Placed; tool: Tool; color: string; size: number; points: Point[]; ahead?: Point[] };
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
    ctx.fill(toPath(outline(ink.tool, ink.size, ink.points))); // uguale a quello che resta quando si stacca
    // La punta prevista, a parte: il tratto già scritto non cambia quando la previsione si corregge.
    // Solo se è più lunga della riga è larga, se no il contorno di due punti vicini sarebbe un puntino tondo.
    const tip = ink.ahead && [...ink.points.slice(-3), ...ink.ahead];
    const [lx, ly] = ink.points.at(-1)!, [ax, ay] = ink.ahead?.at(-1) ?? [lx, ly];
    if (tip && Math.hypot(ax - lx, ay - ly) >= ink.size) ctx.fill(toPath(outline(ink.tool, ink.size, tip)));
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
