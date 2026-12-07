import './style.css';
import { fit, pinch, recenter, toPage, type Camera, type XY } from './camera';
import { A4, drawLive, drawPage, drawStroke, resize } from './render';
import { NotesDB, Page, type Point } from './store';

const PEN = { color: '#1c1c1e', size: 3 };

const pageCanvas = document.querySelector<HTMLCanvasElement>('#page')!;
const liveCanvas = document.querySelector<HTMLCanvasElement>('#live')!;
const undoBtn = document.querySelector<HTMLButtonElement>('#undo')!;
const redoBtn = document.querySelector<HTMLButtonElement>('#redo')!;
const errorBox = document.querySelector<HTMLElement>('#error')!;
const pageCtx = pageCanvas.getContext('2d')!;
const liveCtx = liveCanvas.getContext('2d', { desynchronized: true })!;

function showError(what: string, e: unknown) {
  console.error(e);
  errorBox.hidden = false;
  errorBox.textContent = `${what}: ${e instanceof Error ? e.message : e}`;
}

const page = new Page(new NotesDB(), 'pagina-1', (e) => showError('Salvataggio non riuscito', e));
let loaded = false; // finché la pagina non è caricata la penna non scrive: load() sostituirebbe i tratti nuovi

let cam: Camera = fit(A4.w, A4.h, innerWidth, innerHeight);
let viewport = { w: innerWidth, h: innerHeight };
let current: { pointerId: number; points: Point[] } | null = null;
const fingers = new Map<number, XY>();

let frame = 0;
let pageDirty = false;
function schedule(redrawPage = false) {
  pageDirty ||= redrawPage;
  frame ||= requestAnimationFrame(() => {
    frame = 0;
    if (pageDirty) drawPage(pageCtx, cam, page.strokes);
    pageDirty = false;
    drawLive(liveCtx, cam, current?.points ?? [], PEN.size, PEN.color);
  });
}

function refreshButtons() {
  undoBtn.disabled = !page.canUndo;
  redoBtn.disabled = !page.canRedo;
}

function onResize() {
  cam = recenter(cam, viewport.w, viewport.h, innerWidth, innerHeight); // rotazione: resta al centro ciò che era al centro
  viewport = { w: innerWidth, h: innerHeight };
  resize(pageCtx);
  resize(liveCtx);
  schedule(true);
}

const pagePoint = (e: PointerEvent): Point => {
  const p = toPage(cam, { x: e.clientX, y: e.clientY });
  return [p.x, p.y, e.pressure];
};

function endStroke() {
  if (!current) return;
  const s = page.add({ ...PEN, points: current.points });
  current = null;
  drawStroke(pageCtx, cam, s);
  schedule();
  refreshButtons();
}

liveCanvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    return;
  }
  // Disegnano la Pencil e il mouse (prove dal portatile); il dito mai, così il palmo non lascia segni.
  if (!loaded || e.button !== 0) return;
  endStroke(); // un tratto rimasto aperto non deve bloccare la penna
  liveCanvas.setPointerCapture(e.pointerId);
  current = { pointerId: e.pointerId, points: [pagePoint(e)] };
  schedule();
});

liveCanvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') {
    if (!fingers.has(e.pointerId)) return;
    const before = [...fingers.values()].slice(0, 2);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size !== 2 || current) return; // mentre la Pencil scrive, palmo e dita non spostano la pagina
    const [a1, b1] = [...fingers.values()];
    cam = pinch(cam, before[0], before[1], a1, b1);
    schedule(true);
    return;
  }
  if (current?.pointerId !== e.pointerId) return;
  // La Pencil campiona a 240 Hz: gli eventi intermedi arrivano solo qui.
  const events = e.getCoalescedEvents?.() ?? [];
  for (const ev of events.length ? events : [e]) current.points.push(pagePoint(ev));
  schedule();
});

const onUp = (e: PointerEvent) => {
  if (e.pointerType === 'touch') return fingers.delete(e.pointerId);
  if (current?.pointerId !== e.pointerId) return;
  if (e.type === 'pointerup') {
    // L'ultimo campione: su pointerup la pressione vale 0, quindi si tiene quella del punto prima.
    const [x, y] = pagePoint(e);
    const last = current.points.at(-1)!;
    if (x !== last[0] || y !== last[1]) current.points.push([x, y, last[2]]);
  }
  endStroke(); // anche su pointercancel (es. Scribble): l'inchiostro già scritto resta
};
liveCanvas.addEventListener('pointerup', onUp);
liveCanvas.addEventListener('pointercancel', onUp);

// Senza questi Safari scorre o zooma la pagina e Scribble ruba i tratti.
for (const type of ['touchstart', 'touchmove'] as const) {
  liveCanvas.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener('gesturestart', (e) => e.preventDefault());

undoBtn.addEventListener('click', () => { page.undo(); refreshButtons(); schedule(true); });
redoBtn.addEventListener('click', () => { page.redo(); refreshButtons(); schedule(true); });
addEventListener('resize', onResize);

navigator.storage?.persist?.();
onResize();
try {
  await page.load();
  loaded = true;
} catch (e) {
  showError('Impossibile aprire gli appunti salvati', e);
}
schedule(true);
refreshButtons();
