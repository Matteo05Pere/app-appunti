/** schermo = pagina * scale + (x, y) */
export interface Camera { x: number; y: number; scale: number }
export type XY = { x: number; y: number };

const MIN_SCALE = 0.25;
const MAX_SCALE = 8;

export const toPage = (c: Camera, s: XY): XY => ({ x: (s.x - c.x) / c.scale, y: (s.y - c.y) / c.scale });

/** Inquadra il documento largo `docW` sulla larghezza dello schermo, a partire dall'alto. */
export function fitWidth(docW: number, screenW: number, top: number): Camera {
  const scale = Math.min(MAX_SCALE, (screenW * 0.94) / docW);
  return { scale, x: (screenW - docW * scale) / 2, y: top };
}

/** Il documento deve sempre attraversare il centro dello schermo: non si perde mai fuori vista. */
export function clamp(c: Camera, docW: number, docH: number, screenW: number, screenH: number): Camera {
  const lim = (v: number, size: number, screen: number) => Math.min(screen / 2, Math.max(screen / 2 - size * c.scale, v));
  return { scale: c.scale, x: lim(c.x, docW, screenW), y: lim(c.y, docH, screenH) };
}

/** Due dita passano da (a0, b0) a (a1, b1): il punto della pagina sotto il loro centro resta sotto il centro. */
export function pinch(c: Camera, a0: XY, b0: XY, a1: XY, b1: XY): Camera {
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, d0 > 0 ? (c.scale * d1) / d0 : c.scale));
  const p = toPage(c, { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 });
  const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  return { scale, x: m1.x - p.x * scale, y: m1.y - p.y * scale };
}

/** Lo schermo cambia misura (rotazione, Split View): il punto che era al centro resta al centro, zoom invariato. */
export const recenter = (c: Camera, oldW: number, oldH: number, newW: number, newH: number): Camera =>
  ({ ...c, x: c.x + (newW - oldW) / 2, y: c.y + (newH - oldH) / 2 });
