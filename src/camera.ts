/** schermo = pagina * scale + (x, y) */
export interface Camera { x: number; y: number; scale: number }
export type XY = { x: number; y: number };

/** Margine ai lati della pagina, in frazione della larghezza dello schermo. */
const MARGIN = 0.03;
/** Fino a 4 volte la misura di partenza: basta per i dettagli, senza perdersi nella pagina. */
const MAX_ZOOM = 4;

export const toPage = (c: Camera, s: XY): XY => ({ x: (s.x - c.x) / c.scale, y: (s.y - c.y) / c.scale });

/** Misura di partenza: il quaderno largo quanto lo schermo meno un piccolo margine. È anche lo zoom minimo. */
const fitScale = (docW: number, screenW: number) => (screenW * (1 - 2 * MARGIN)) / docW;

export function zoomRange(docW: number, screenW: number) {
  const fit = fitScale(docW, screenW);
  return { min: fit, max: fit * MAX_ZOOM };
}

/** Inquadra il documento largo `docW` sulla larghezza dello schermo, a partire dall'alto. */
export function fitWidth(docW: number, screenW: number, top: number): Camera {
  const scale = fitScale(docW, screenW);
  return { scale, x: (screenW - docW * scale) / 2, y: top };
}

/**
 * La pagina non va mai dove vuole: mai più piccola della misura di partenza (quindi centrata in larghezza),
 * mai oltre i bordi del quaderno; sopra si ferma sotto la barra, sotto al fondo dello schermo.
 */
export function clamp(c: Camera, docW: number, docH: number, screen: { w: number; h: number; top: number }): Camera {
  const range = zoomRange(docW, screen.w);
  const scale = Math.min(range.max, Math.max(range.min, c.scale));
  // Se lo zoom era oltre i limiti si corregge attorno al centro dello schermo.
  const k = scale / c.scale;
  const cx = screen.w / 2, cy = screen.h / 2;
  const m = screen.w * MARGIN;
  const x = Math.min(m, Math.max(screen.w - m - docW * scale, cx - (cx - c.x) * k));
  const y = Math.min(screen.top, Math.max(Math.min(screen.top, screen.h - m - docH * scale), cy - (cy - c.y) * k));
  return { scale, x, y };
}

/**
 * Due dita passano da (a0, b0) a (a1, b1): il punto della pagina sotto il loro centro resta sotto il centro.
 * Lo zoom si ferma ai limiti di `range` restando sotto le dita (non salta verso il centro dello schermo).
 */
export function pinch(c: Camera, a0: XY, b0: XY, a1: XY, b1: XY, range = { min: 0, max: Infinity }): Camera {
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
  const scale = Math.min(range.max, Math.max(range.min, d0 > 0 ? (c.scale * d1) / d0 : c.scale));
  const p = toPage(c, { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 });
  const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  return { scale, x: m1.x - p.x * scale, y: m1.y - p.y * scale };
}

/** Lo schermo cambia misura (rotazione, Split View): il punto che era al centro resta al centro, zoom invariato. */
export const recenter = (c: Camera, oldW: number, oldH: number, newW: number, newH: number): Camera =>
  ({ ...c, x: c.x + (newW - oldW) / 2, y: c.y + (newH - oldH) / 2 });
