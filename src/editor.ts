import { clamp, fitWidth, pinch, recenter, toPage, zoomRange, type Camera, type XY } from './camera';
import { Doc } from './doc';
import { bbox, boxOf, cutStroke, erasedByScribble, isScribble, lassoed, layout, nearlyStraight, pageAt, round, straightLine, touches, transform, unionBox, type Placed } from './geometry';
import { inkColor, strokeOutline } from './ink';
import { BACKGROUNDS } from './paper';
import { HANDLE_RADIUS, PageImages, drawLive, drawNewStroke, drawPages, resize, selectionBox, type Live } from './render';
import { loadPresets, newId, type NotesDB, type PageRec, type Point, type Stroke, type Tool } from './store';
import { Toolbar, colorName, colorsOf } from './toolbar';
import { askText, h, iconButton, icons, openPopover, prefs } from './ui';

const ERASER_PX = 12;
/** Tocco a due o tre dita (annulla, ripeti): breve, fermo, e con le dita che arrivano insieme (il palmo no). */
const TAP_MS = 300;
const TAP_TOGETHER_MS = 150;
/** Sotto questo spostamento (~2 mm sull'iPad) un dito è fermo: il palmo appoggiato trema ma non sposta la pagina. */
const MOVE_PX = 12;
/** Un dito che arriva entro questo tempo dall'ultimo contatto della Pencil è il palmo, non un dito. */
const PALM_MS = 300;
/** Un tocco fermo da più di così quando arrivano altre dita è il palmo appoggiato: non conta più. */
const PALM_REST_MS = 500;
/** Annulla e ripeti col tocco solo se la Pencil è ferma da tanto: spostando la mano, il palmo tocca in due punti come due dita. */
const TAP_AFTER_PEN_MS = 1000;
/** Dopo questo tempo senza zoom le pagine si ridisegnano nitide alla scala nuova. */
const SHARP_AFTER_MS = 180;
/** Punta ferma a fine tratto per tanto così: il tratto diventa una riga dritta (come Note, Notability, GoodNotes). */
const HOLD_MS = 500;
/** La punta conta come ferma finché resta entro questi pixel: tenuta in mano non sta mai ferma del tutto. */
const HOLD_MOVE_PX = 5;
/** Si raddrizzano solo tratti lunghi almeno così sullo schermo (~1 cm sull'iPad): le lettere no. */
const STRAIGHT_MIN_PX = 50;
/** Di quanto si sposta la copia fatta con "Duplica", in punti della pagina: abbastanza da vedere che sono due. */
const DUPLICATE_OFFSET = 24;
/** Un lazo più piccolo di così (pixel dello schermo) è un tocco: lì si offre "Incolla". */
const TAP_LASSO_PX = 12;
/** Quanto avanti si disegna la punta prevista da Safari: circa un fotogramma. */
const AHEAD_MS = 20;
/** Ogni quanto si guarda se il tratto in corso è uno scarabocchio (costa: confronta coi tratti della pagina). */
const SCRIBBLE_CHECK_MS = 50;

type Copied = Pick<Stroke, 'tool' | 'color' | 'size' | 'points'>;
const CLIPBOARD = 'appunti:copiati';
// In memoria per questo avvio, e su localStorage perché resti anche se l'iPad chiude l'app; vale tra quaderni diversi.
let copied: Copied[] | undefined;
function clipboard(): Copied[] | undefined {
  if (copied) return copied;
  const saved = prefs.get(CLIPBOARD);
  return Array.isArray(saved) && saved.every((s) => Array.isArray(s?.points)) ? (copied = saved as Copied[]) : undefined;
}

export interface EditorHost {
  back(folderId: string): void;
  error(what: string, e: unknown): void;
  exportPdf(doc: Doc): void;
  /** Immagine della pagina PDF alla risoluzione chiesta (o una più bassa intanto); chiama onReady quando ce n'è una migliore. */
  pdfImage(db: NotesDB, page: PageRec, pixelsPerPoint: number, onReady: () => void): CanvasImageSource | undefined;
}

type Gesture =
  // `straight`: la punta è rimasta ferma e il tratto è diventato una riga, che ora segue la punta restando dritta.
  // `scribbled`: i tratti che lo scarabocchio in corso sta già cancellando (nascosti finché non si stacca).
  // `ahead`: dove Safari prevede che sarà la punta tra un istante; si disegna in punta e basta, non si salva.
  | { kind: 'ink'; id: number; q: Placed; points: Point[]; straight?: { step: number; pressure: number }; tool: Tool; color: string; size: number;
      scribbled?: Stroke[]; checked?: number; ahead?: Point[] }
  // Gomma parziale: per ogni tratto tagliato l'originale (nascosto) e i pezzi che ne restano.
  | { kind: 'erase'; id: number; erased: Stroke[]; at: XY; cut?: Map<number, { q: Placed; orig: Stroke; pieces: Stroke[] }> }
  // Lazo a rettangolo: `from` è l'angolo di partenza e il poligono è il rettangolo fino al punto attuale.
  | { kind: 'lasso'; id: number; q: Placed; poly: XY[]; from?: XY }
  | { kind: 'drag'; id: number; mode: 'move' | 'scale'; from: XY; base: { dx: number; dy: number; k: number } };

type Selection = NonNullable<Live['selection']>;

/** Apre il quaderno in `root`; restituisce la funzione che chiude l'editor. */
export async function openEditor(root: HTMLElement, db: NotesDB, notebookId: string, host: EditorHost) {
  const [opened, presets] = await Promise.all([
    Doc.open(db, notebookId, (e) => host.error('Salvataggio non riuscito', e)),
    loadPresets(db),
  ]);
  if (!opened) return undefined;
  const doc: Doc = opened;

  // ---------- DOM ----------
  const pageCanvas = h('canvas', { class: 'layer' });
  const liveCanvas = h('canvas', { class: 'layer' });
  const pageCtx = pageCanvas.getContext('2d')!;
  const liveCtx = liveCanvas.getContext('2d', { desynchronized: true })!;
  const toolbar = new Toolbar(db, presets, {
    back: () => host.back(doc.notebook.folderId),
    rename: async () => {
      const title = await askText('Nome del quaderno', doc.notebook.title);
      if (title) { doc.update({ title }); refresh(); }
    },
    undo: () => undo(),
    redo: () => redo(),
    more: (anchor) => openMenu(anchor),
    changed: () => { if (toolbar.tool !== 'lasso') { clearSelection(); pasteAt = null; schedule(); } },
    error: (what, e) => host.error(what, e),
  });

  const selDelete = iconButton(icons.trash, 'Elimina selezione');
  const selDuplicate = h('button', { type: 'button' }, 'Duplica');
  const selCopy = h('button', { type: 'button' }, 'Copia');
  const selColors = h('div', { class: 'sel-colors' });
  const selbar = h('div', { class: 'selbar glass', hidden: '' }, h('div', { class: 'sel-actions' }, selDuplicate, selCopy, selDelete), selColors);
  const pasteBtn = h('button', { type: 'button', class: 'paste glass', hidden: '' }, 'Incolla');
  /** Selezione di soli evidenziatori: colori dell'evidenziatore; altrimenti quelli della penna, che cambiano solo i tratti a penna. */
  function fillSelbar(strokes: Stroke[]) {
    const tool: Tool = strokes.every((s) => s.tool === 'highlighter') ? 'highlighter' : 'pen';
    const colors = colorsOf(tool); // gli stessi del pannello della penna
    selColors.style.setProperty('--cols', String(Math.min(8, colors.length)));
    selColors.replaceChildren(...colors.map((color) => {
      const b = h('button', { type: 'button', class: 'swatch-btn', 'aria-label': colorName(color) });
      b.style.setProperty('--c', inkColor(color, !!doc.notebook.dark));
      b.addEventListener('click', () => recolorSelection(color, tool));
      return b;
    }));
  }

  const pageCount = h('div', { class: 'pagecount glass' });
  const editor = h('div', { class: 'editor' }, pageCanvas, liveCanvas, selbar, pasteBtn, pageCount, toolbar.el);
  root.replaceChildren(editor);

  // ---------- stato ----------
  let lay = layout(doc.pages);
  // La misura vera è quella del canvas, non della finestra: sull'iPad le due possono restare diverse per un po'.
  let viewport = { w: pageCanvas.clientWidth || innerWidth, h: pageCanvas.clientHeight || innerHeight };
  const top = () => toolbar.el.getBoundingClientRect().bottom + 12;
  const savedCam = prefs.get(`cam:${notebookId}`) as Camera | undefined;
  let cam: Camera = savedCam && [savedCam.x, savedCam.y, savedCam.scale].every(Number.isFinite)
    ? savedCam : fitWidth(lay.w, viewport.w, top());
  let gesture: Gesture | null = null;
  let selection: Selection | null = null;
  const hidden = new Set<number>(); // tratti cancellati in corso o selezionati: non stanno sul canvas della pagina
  /** Dita giù: dove sono, da dove e da quando sono partite, e se si sono già spostate oltre MOVE_PX. */
  const fingers = new Map<number, { at: XY; start: XY; t: number; moved: boolean }>();
  /**
   * Dita appoggiate dal primo all'ultimo: se restano ferme e poco è un tocco a più dita (annulla, ripeti);
   * `last` è quando è arrivato l'ultimo dito; `cam` è dov'era la pagina al primo dito, per rimetterla
   * a posto se si scopre che era il palmo.
   */
  let session: { t: number; last: number; max: number; moved: boolean; cam: Camera } | null = null;
  // Ultimo contatto della Pencil. Non quando è solo sospesa sopra lo schermo: chi la tiene vicina mentre zooma
  // con l'altra mano non deve vedersi ignorare le dita.
  let penAt = -Infinity;
  let loaded = true;

  const setCam = (c: Camera) => {
    const before = cam.scale;
    cam = clamp(c, lay.w, lay.h, { ...viewport, top: top() });
    if (cam.scale !== before) zoomed();
    schedule(true);
  };
  const docPoint = (e: { clientX: number; clientY: number }) => toPage(cam, { x: e.clientX, y: e.clientY });
  const local = (p: XY, q: Placed): XY => ({ x: p.x - q.x, y: p.y - q.y });
  const pointOf = (e: PointerEvent, q: Placed): Point => {
    const p = local(docPoint(e), q);
    return [round(p.x), round(p.y), Math.round(e.pressure * 1000) / 1000];
  };

  // ---------- disegno ----------
  let raf = 0;
  let pageDirty = true;
  const images = new PageImages();
  function schedule(pageToo = false) {
    pageDirty ||= pageToo;
    raf ||= requestAnimationFrame(frame);
  }
  /** Il contenuto delle pagine è cambiato (non solo dove sono): le loro immagini si rifanno. */
  function redraw(pageId?: string) {
    images.invalidate(pageId);
    schedule(true);
  }
  /** Solo il pezzo di pagina dove stanno questi tratti. */
  function redrawArea(pageId: string, strokes: readonly Stroke[]) {
    if (!strokes.length) return;
    const b = unionBox(strokes.map(boxOf)), m = Math.max(...strokes.map((s) => s.size)) + 2;
    images.invalidate(pageId, { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });
    schedule(true);
  }
  // Durante lo zoom le immagini delle pagine si stirano; ferme le dita, si rifanno nitide alla scala nuova.
  let zoomAt = -Infinity, sharpTimer = 0;
  function zoomed() {
    zoomAt = performance.now();
    clearTimeout(sharpTimer);
    sharpTimer = setTimeout(() => schedule(true), SHARP_AFTER_MS + 20);
  }
  function frame() {
    raf = 0;
    if (pageDirty) {
      pageDirty = false;
      pageCount.textContent = `Pagina ${doc.pages.indexOf(currentPage().page) + 1} di ${doc.pages.length}`;
      const tl = toPage(cam, { x: 0, y: 0 });
      drawPages(pageCtx, cam, {
        placed: lay.placed,
        view: { ...tl, w: viewport.w / cam.scale, h: viewport.h / cam.scale },
        background: doc.notebook.background,
        dark: doc.notebook.dark,
        strokesOf: (id) => doc.strokesOn(id),
        hidden,
        pdfImage: (page) => host.pdfImage(db, page, cam.scale * devicePixelRatio, () => redraw(page.id)),
        images,
        sharp: performance.now() - zoomAt >= SHARP_AFTER_MS,
      });
    }
    drawLive(liveCtx, cam, {
      dark: doc.notebook.dark,
      ink: gesture?.kind === 'ink' ? gesture : undefined,
      lasso: gesture?.kind === 'lasso' ? gesture : undefined,
      selection: selection ?? undefined,
      eraser: gesture?.kind === 'erase' ? { at: gesture.at, r: ERASER_PX } : undefined,
      pieces: gesture?.kind === 'erase' && gesture.cut ? [...gesture.cut.values()].map(({ q, pieces }) => ({ q, strokes: pieces })) : undefined,
    });
    placeSelbar();
    placePaste();
  }

  /** Dove si è toccato col lazo per incollare: lì sta il pulsante, e lì arriva la copia. */
  let pasteAt: { q: Placed; at: XY } | null = null;
  function placePaste() {
    pasteBtn.hidden = !pasteAt;
    if (!pasteAt) return;
    const x = cam.x + (pasteAt.q.x + pasteAt.at.x) * cam.scale, y = cam.y + (pasteAt.q.y + pasteAt.at.y) * cam.scale;
    pasteBtn.style.transform = `translate(${x - pasteBtn.offsetWidth / 2}px, ${Math.max(top(), y - pasteBtn.offsetHeight - 12)}px)`;
  }

  function placeSelbar() {
    selbar.hidden = !selection || gesture?.kind === 'drag';
    if (selbar.hidden || !selection) return;
    const b = selectionBox(selection);
    const x = cam.x + (selection.q.x + b.x) * cam.scale;
    const yTop = cam.y + (selection.q.y + b.y) * cam.scale - selbar.offsetHeight - 10;
    const y = yTop > top() ? yTop : cam.y + (selection.q.y + b.y + b.h) * cam.scale + 14;
    selbar.style.transform = `translate(${Math.max(8, Math.min(x, viewport.w - selbar.offsetWidth - 8))}px, ${y}px)`;
  }

  function refresh() {
    editor.classList.toggle('dark', !!doc.notebook.dark); // capsule scure sulla carta scura
    toolbar.refresh({ title: doc.notebook.title, canUndo: doc.canUndo, canRedo: doc.canRedo, dark: !!doc.notebook.dark });
  }

  // ---------- modifiche ----------
  function commit(op: Parameters<Doc['commit']>[0]) {
    doc.commit(op);
    afterChange();
  }
  function afterChange() {
    images.invalidate();
    lay = layout(doc.pages);
    refresh();
    setCam(cam); // una pagina tolta può lasciare la vista oltre la fine del quaderno
  }
  let noteEl: HTMLElement | null = null;
  function note(text: string) {
    noteEl?.remove();
    const el = noteEl = h('div', { class: 'note glass', role: 'status' }, text);
    root.append(el);
    setTimeout(() => el.remove(), 1200);
  }
  function undo() { endGesture(); clearSelection(); doc.undo(); afterChange(); }
  function redo() { endGesture(); clearSelection(); doc.redo(); afterChange(); }

  function clearSelection() {
    if (!selection) return;
    selection = null;
    hidden.clear();
    redraw();
  }
  function select(q: Placed, strokes: Stroke[]) {
    hidden.clear();
    if (!strokes.length) return clearSelection();
    selection = { q, strokes, box: unionBox(strokes.map((s) => bbox(strokeOutline(s)))), dx: 0, dy: 0, k: 1 };
    fillSelbar(strokes);
    for (const s of strokes) hidden.add(s.id);
    redraw();
  }
  function recolorSelection(color: string, tool: Tool) {
    if (!selection) return;
    const after = selection.strokes.map((s) => (s.tool === tool ? { ...s, color } : s));
    commit({ before: selection.strokes, after });
    select(selection.q, after);
  }
  selDelete.addEventListener('click', () => {
    if (!selection) return;
    commit({ before: selection.strokes, after: [] });
    clearSelection();
  });
  /** Tratti nuovi sulla pagina di `q`, uguali a `strokes` ma spostati: id nuovi, quindi sopra a tutto. */
  const copiesOn = (q: Placed, strokes: Copied[], dx: number, dy: number): Stroke[] => strokes.map(({ tool, color, size, points }) =>
    ({ id: doc.newStrokeId(), pageId: q.page.id, tool, color, size, points: points.map(([x, y, p]) => [x + dx, y + dy, p] as Point) }));
  function addCopies(q: Placed, strokes: Stroke[]) {
    commit({ before: [], after: strokes });
    select(q, strokes); // la copia resta selezionata, pronta da trascinare
  }
  selDuplicate.addEventListener('click', () => {
    if (selection) addCopies(selection.q, copiesOn(selection.q, selection.strokes, DUPLICATE_OFFSET, DUPLICATE_OFFSET));
  });
  selCopy.addEventListener('click', () => {
    if (!selection) return;
    copied = selection.strokes.map(({ tool, color, size, points }) => ({ tool, color, size, points }));
    prefs.set(CLIPBOARD, copied);
    selCopy.textContent = 'Copiato';
    setTimeout(() => (selCopy.textContent = 'Copia'), 1500);
  });
  pasteBtn.addEventListener('click', () => {
    const where = pasteAt, strokes = clipboard();
    pasteAt = null;
    schedule();
    if (!where || !strokes?.length) return;
    // Il centro della copia va dove si è toccato.
    const b = bbox(strokes.flatMap((s) => s.points));
    addCopies(where.q, copiesOn(where.q, strokes, where.at.x - (b.x + b.w / 2), where.at.y - (b.y + b.h / 2)));
  });

  // ---------- pagine ----------
  // Pagina bianca grande come `like` (anche dopo una slide PDF), in posizione `index`.
  const blankPage = (index: number, like: PageRec): PageRec => ({ id: newId(), notebookId, index, w: like.w, h: like.h });

  /** La pagina al centro dello schermo (o la più vicina): quella su cui agisce il menu ⋯. */
  function currentPage(): Placed {
    const y = toPage(cam, { x: 0, y: (top() + viewport.h) / 2 }).y;
    const gap = (q: Placed) => Math.max(0, q.y - y, y - q.y - q.page.h);
    return lay.placed.reduce((a, b) => (gap(b) < gap(a) ? b : a));
  }

  function insertPageAfter(q: Placed) {
    clearSelection();
    const next = doc.pages[doc.pages.indexOf(q.page) + 1];
    // shortcut: indice a metà tra le vicine; dopo ~50 inserimenti nello stesso punto i numeri si confondono, allora rinumerare.
    const page = blankPage(next ? (q.page.index + next.index) / 2 : q.page.index + 1, q.page);
    commit({ before: [], after: [], pageAdded: page });
    const placed = lay.placed.find((p) => p.page === page)!;
    setCam({ ...cam, y: top() - placed.y * cam.scale });
  }

  function deletePage(q: Placed) {
    if (doc.pages.length <= 1) return;
    clearSelection();
    commit({ before: [...doc.strokesOn(q.page.id)], after: [], pageRemoved: q.page });
  }

  function openMenu(anchor: HTMLElement) {
    const q = currentPage();
    const item = (label: string, fn: () => void, disabled = false) => {
      const b = h('button', { type: 'button', class: 'menu-item' }, label);
      b.disabled = disabled;
      b.addEventListener('click', () => { close(); fn(); });
      return b;
    };
    const bgBtns = BACKGROUNDS.map(({ value, label }) => item(label, () => { doc.update({ background: value }); redraw(); }));
    bgBtns.forEach((b, i) => { b.className = 'pill'; b.setAttribute('aria-pressed', String(BACKGROUNDS[i].value === doc.notebook.background)); });
    const dark = h('input', { type: 'checkbox', role: 'switch' });
    dark.checked = !!doc.notebook.dark;
    dark.addEventListener('change', () => { doc.update({ dark: dark.checked }); refresh(); redraw(); });
    const close = openPopover(anchor,
      h('div', { class: 'label' }, `Pagina ${doc.pages.indexOf(q.page) + 1} di ${doc.pages.length}`),
      item('Inserisci pagina dopo questa', () => insertPageAfter(q)),
      item('Elimina questa pagina', () => deletePage(q), doc.pages.length <= 1),
      h('div', { class: 'label' }, 'Sfondo delle pagine'),
      h('div', { class: 'pills' }, ...bgBtns),
      h('label', { class: 'toggle' }, dark, 'Carta scura'),
      item('Esporta PDF', () => host.exportPdf(doc)));
  }

  // ---------- penna e mouse ----------
  function startGesture(e: PointerEvent) {
    pasteAt = null;
    const p = docPoint(e);
    const id = e.pointerId;
    const preset = toolbar.preset;
    if (preset) {
      const q = pageAt(lay.placed, p);
      if (!q) return;
      clearSelection();
      // Strumento, colore e spessore si fissano adesso: se durante il tratto si tocca la barra, il tratto non cambia.
      gesture = { kind: 'ink', id, q, points: [pointOf(e, q)], tool: preset.tool, color: preset.color, size: preset.size };
      watchHold(e, true);
    } else if (toolbar.tool === 'eraser') {
      gesture = { kind: 'erase', id, erased: [], at: { x: e.clientX, y: e.clientY }, cut: toolbar.eraser === 'partial' ? new Map() : undefined };
      erase(e);
    } else if (selection && hitSelection(p)) {
      const lp = local(p, selection.q);
      const b = selectionBox(selection);
      const onHandle = Math.hypot(lp.x - (b.x + b.w), lp.y - (b.y + b.h)) <= (HANDLE_RADIUS + 10) / cam.scale;
      gesture = { kind: 'drag', id, mode: onHandle ? 'scale' : 'move', from: lp, base: { dx: selection.dx, dy: selection.dy, k: selection.k } };
    } else {
      clearSelection();
      const q = pageAt(lay.placed, p);
      if (!q) return;
      const lp = local(p, q);
      gesture = { kind: 'lasso', id, q, poly: [lp], from: toolbar.lasso === 'rect' ? lp : undefined };
    }
    liveCanvas.setPointerCapture(id);
    schedule();
  }

  function hitSelection(p: XY) {
    if (!selection) return false;
    const lp = local(p, selection.q);
    const b = selectionBox(selection);
    const m = (HANDLE_RADIUS + 10) / cam.scale;
    return lp.x >= b.x - m && lp.x <= b.x + b.w + m && lp.y >= b.y - m && lp.y <= b.y + b.h + m;
  }

  // ---------- punta ferma: riga dritta ----------
  const hold = { timer: 0, from: { x: 0, y: 0 } };
  /** A ogni spostamento vero della punta il conto riparte; se resta ferma per HOLD_MS, si prova a raddrizzare. */
  function watchHold(e: PointerEvent, restart = false) {
    const g = gesture;
    if (g?.kind !== 'ink' || g.straight) return;
    if (!restart && Math.hypot(e.clientX - hold.from.x, e.clientY - hold.from.y) < HOLD_MOVE_PX) return;
    hold.from = { x: e.clientX, y: e.clientY };
    clearTimeout(hold.timer);
    hold.timer = setTimeout(() => straighten(g), HOLD_MS);
  }
  function straighten(g: Extract<Gesture, { kind: 'ink' }>) {
    if (gesture !== g || !nearlyStraight(g.points, STRAIGHT_MIN_PX / cam.scale, 4 / cam.scale)) return;
    // Punti distanti come quelli scritti: lo spessore (simulato dalla velocità) resta quello del tratto.
    let path = 0, steps = 0, pressure = 0;
    g.points.forEach(([x, y, p], i) => {
      pressure += p / g.points.length;
      if (!i) return;
      const d = Math.hypot(x - g.points[i - 1][0], y - g.points[i - 1][1]);
      if (d) { path += d; steps++; }
    });
    g.straight = { step: Math.max(0.5, path / steps), pressure };
    g.ahead = undefined;
    lineTo(g, g.points.at(-1)!);
    schedule();
  }
  function lineTo(g: Extract<Gesture, { kind: 'ink' }>, [x, y]: Point) {
    const [ax, ay] = g.points[0];
    g.points = straightLine({ x: ax, y: ay }, { x, y }, g.straight!.step, g.straight!.pressure);
  }

  function moveGesture(e: PointerEvent) {
    const g = gesture!;
    if (g.kind === 'ink' && g.straight) lineTo(g, pointOf(e, g.q));
    else if (g.kind === 'ink') g.points.push(pointOf(e, g.q));
    else if (g.kind === 'erase') erase(e);
    else if (g.kind === 'lasso') {
      const lp = local(docPoint(e), g.q);
      if (g.from) g.poly = [g.from, { x: lp.x, y: g.from.y }, lp, { x: g.from.x, y: lp.y }, g.from];
      else g.poly.push(lp);
    }
    else if (selection) {
      const lp = local(docPoint(e), selection.q);
      if (g.mode === 'move') {
        selection.dx = g.base.dx + lp.x - g.from.x;
        selection.dy = g.base.dy + lp.y - g.from.y;
      } else {
        const ax = selection.box.x + g.base.dx, ay = selection.box.y + g.base.dy;
        const ratio = Math.hypot(lp.x - ax, lp.y - ay) / Math.max(1, Math.hypot(g.from.x - ax, g.from.y - ay));
        selection.k = Math.min(10, Math.max(0.1, g.base.k * ratio));
      }
    }
  }

  function erase(e: PointerEvent) {
    const g = gesture;
    if (g?.kind !== 'erase') return;
    g.at = { x: e.clientX, y: e.clientY };
    const p = docPoint(e);
    const q = pageAt(lay.placed, p);
    if (!q) return;
    const lp = local(p, q);
    const r = ERASER_PX / cam.scale;
    let hit = false;
    if (g.cut) {
      const newId = () => doc.newStrokeId();
      for (const s of doc.strokesOn(q.page.id)) {
        const pieces = !hidden.has(s.id) && cutStroke(s, lp, r, newId);
        if (pieces) { hidden.add(s.id); g.cut.set(s.id, { q, orig: s, pieces }); hit = true; }
      }
      for (const c of g.cut.values()) {
        if (c.q !== q) continue;
        const next = c.pieces.flatMap((s) => cutStroke(s, lp, r, newId) ?? [s]);
        if (next.length !== c.pieces.length || next.some((s, i) => s !== c.pieces[i])) { c.pieces = next; hit = true; }
      }
      if (hit) redraw(q.page.id);
      return;
    }
    for (const s of doc.strokesOn(q.page.id)) {
      if (!hidden.has(s.id) && touches(s, lp, r)) {
        hidden.add(s.id);
        g.erased.push(s);
        hit = true;
      }
    }
    if (hit) redraw(q.page.id);
  }

  function predicted(e: PointerEvent, g: Extract<Gesture, { kind: 'ink' }>): Point[] {
    const pressure = g.points.at(-1)![2];
    // Solo il primo pezzetto di futuro: più avanti la previsione sbaglia e la punta andrebbe avanti e indietro.
    return (e.getPredictedEvents?.() ?? []).filter((ev) => ev.timeStamp - e.timeStamp <= AHEAD_MS).slice(0, 3)
      .map((ev) => { const [x, y] = pointOf(ev, g.q); return [x, y, pressure]; });
  }

  /** Lo scarabocchio cancella già mentre si fa: appena è riconosciuto, i tratti sotto spariscono. Staccando si conferma. */
  function liveScribble(g: Extract<Gesture, { kind: 'ink' }>, t: number) {
    if (g.points.length < 8 || t - (g.checked ?? -Infinity) < SCRIBBLE_CHECK_MS) return;
    g.checked = t;
    const erased = isScribble(g.points) ? erasedByScribble(doc.strokesOn(g.q.page.id), g.points, g.size / 2) : [];
    const before = g.scribbled ?? [];
    if (erased.length === before.length && erased.every((s, i) => s === before[i])) return;
    for (const s of before) hidden.delete(s.id);
    for (const s of erased) hidden.add(s.id);
    g.scribbled = erased;
    redrawArea(g.q.page.id, [...before, ...erased]);
  }

  function endInk(g: Extract<Gesture, { kind: 'ink' }>) {
    const { q, tool, color, size, points } = g;
    const shown = g.scribbled ?? []; // tratti nascosti dallo scarabocchio mentre si faceva
    for (const s of shown) hidden.delete(s.id);
    // Scarabocchio sopra dei tratti: li cancella interi, e lo scarabocchio non resta.
    if (isScribble(points)) {
      const erased = erasedByScribble(doc.strokesOn(q.page.id), points, size / 2);
      if (erased.length) {
        doc.commit({ before: erased, after: [] });
        refresh();
        return redrawArea(q.page.id, [...shown, ...erased]); // le pagine non cambiano: basta rifare quel pezzo
      }
    }
    redrawArea(q.page.id, shown); // alla fine non era uno scarabocchio: i tratti tornano
    const stroke: Stroke = { id: doc.newStrokeId(), pageId: q.page.id, tool, color, size, points };
    // Si scrive sull'ultima pagina: se ne aggiunge una sotto. Stessa modifica del tratto, così "annulla" toglie entrambi.
    const last = doc.pages.at(-1)!;
    doc.commit({ before: [], after: [stroke], pageAdded: q.page === last ? blankPage(last.index + 1, last) : undefined });
    if (q.page === last) { lay = layout(doc.pages); setCam(cam); } // la pagina nuova sta sotto: le altre non si ridisegnano
    refresh();
    // Il caso di ogni lettera: il tratto si aggiunge sopra la pagina già disegnata, senza ridisegnarla tutta.
    if (!drawNewStroke(pageCtx, cam, q, stroke, doc.notebook.dark, images)) redraw(q.page.id);
  }

  function endGesture(e?: PointerEvent) {
    const g = gesture;
    if (!g) return;
    gesture = null;
    clearTimeout(hold.timer);
    if (g.kind === 'ink' && g.straight) {
      if (e?.type === 'pointerup') lineTo(g, pointOf(e, g.q));
      endInk(g);
    } else if (g.kind === 'ink') {
      if (e?.type === 'pointerup') {
        // L'ultimo campione: su pointerup la pressione vale 0, quindi si tiene quella del punto prima.
        const [x, y] = pointOf(e, g.q);
        const last = g.points.at(-1)!;
        if (x !== last[0] || y !== last[1]) g.points.push([x, y, last[2]]);
      }
      endInk(g);
    } else if (g.kind === 'erase') {
      hidden.clear();
      const cut = [...(g.cut?.values() ?? [])];
      if (cut.length) {
        commit({ before: cut.map((c) => c.orig), after: cut.flatMap((c) => c.pieces) });
        toolbar.returnToInk();
      } else if (g.erased.length) {
        commit({ before: g.erased, after: [] });
        toolbar.returnToInk(); // cancellato qualcosa: si torna a scrivere con l'ultima penna
      } else redraw();
    } else if (g.kind === 'lasso') {
      const b = bbox(g.poly.map(({ x, y }) => [x, y]));
      // Un tocco col lazo, senza tirarlo: se c'è qualcosa di copiato, lì si può incollare.
      if (Math.max(b.w, b.h) * cam.scale < TAP_LASSO_PX && clipboard()) { clearSelection(); pasteAt = { q: g.q, at: g.poly[0] }; }
      else select(g.q, doc.strokesOn(g.q.page.id).filter((s) => lassoed(s, g.poly)));
    } else if (selection) {
      const { q, box, dx, dy, k, strokes } = selection;
      if (dx || dy || k !== 1) {
        const after = strokes.map((s) => transform(s, dx, dy, k, box));
        commit({ before: strokes, after });
        select(q, after);
      }
    }
    schedule();
  }

  // ---------- dita: spostare, zoomare, toccare per annullare ----------
  let glideRaf = 0;
  /** Dove stava la vista negli ultimi istanti dello spostamento con le dita: da qui la velocità al rilascio. */
  let trail: { t: number; x: number; y: number; scale: number }[] = [];
  const stopGlide = () => { cancelAnimationFrame(glideRaf); glideRaf = 0; };
  /**
   * Al rilascio la pagina prosegue per inerzia, solo se le dita stavano scorrendo (non zoomando) fino all'ultimo.
   * La velocità si misura sull'ultimo decimo di secondo: le due dita dell'iPad arrivano nello stesso istante,
   * e tra due eventi soli il tempo è quasi zero e la velocità esce enorme e a caso.
   */
  function fling(now: number) {
    const a = trail[0], b = trail.at(-1);
    if (!a || !b || now - b.t > 50 || b.t - a.t < 20 || Math.abs(b.scale / a.scale - 1) > 0.02) return;
    let vx = (b.x - a.x) / (b.t - a.t), vy = (b.y - a.y) / (b.t - a.t);
    if (Math.hypot(vx, vy) < 0.3) return;
    let last = performance.now();
    const step = (t: number) => {
      const dt = t - last;
      last = t;
      const decay = Math.pow(0.95, dt / 16);
      vx *= decay;
      vy *= decay;
      setCam({ ...cam, x: cam.x + vx * dt, y: cam.y + vy * dt });
      glideRaf = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    glideRaf = requestAnimationFrame(step);
  }

  liveCanvas.addEventListener('pointerdown', (e) => {
    stopGlide();
    if (e.pointerType === 'touch') {
      // Palmo: arriva mentre si scrive o subito dopo. Non entra fra le dita, quindi non sposta niente finché non si alza.
      if (gesture || e.timeStamp - penAt < PALM_MS) return;
      // Un tocco fermo da un po' quando ne arriva un altro è il palmo appoggiato: palmo e un dito scorre,
      // palmo e due dita zooma. Chi zooma appoggia le due dita insieme, chi scorre muove il dito.
      for (const [id, f] of fingers) if (!f.moved && e.timeStamp - f.t > PALM_REST_MS) fingers.delete(id);
      const at = { x: e.clientX, y: e.clientY };
      if (!fingers.size) session = { t: e.timeStamp, last: e.timeStamp, max: 0, moved: false, cam };
      fingers.set(e.pointerId, { at, start: at, t: e.timeStamp, moved: false });
      if (session) { session.last = e.timeStamp; session.max = Math.max(session.max, fingers.size); }
      trail = [];
      return;
    }
    // Disegnano la Pencil e il mouse (prove dal portatile); il dito mai, così il palmo non lascia segni.
    if (!loaded || e.button !== 0 || (e.pointerType !== 'pen' && e.pointerType !== 'mouse')) return;
    if (e.pointerType === 'pen') penAt = e.timeStamp;
    // Le dita già giù quando la Pencil tocca sono il palmo: da qui in poi non contano più, finché non si alzano.
    // Se hanno spostato la pagina era per sbaglio, anche se appoggiate da un pezzo: torna dov'era.
    if (fingers.size && session) setCam(session.cam);
    fingers.clear();
    session = null;
    endGesture(); // un gesto rimasto aperto non deve bloccare la penna
    startGesture(e);
  });

  liveCanvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      const prev = f.at;
      const before = [...fingers.values()].slice(0, 2).map((g) => g.at);
      const at = { x: e.clientX, y: e.clientY };
      f.at = at;
      if (Math.hypot(at.x - f.start.x, at.y - f.start.y) > MOVE_PX) f.moved = true;
      if (f.moved && session) session.moved = true;
      if (gesture) return; // mentre la Pencil scrive, palmo e dita non spostano la pagina
      // Finché nessun dito si è spostato davvero la pagina sta ferma: il palmo appoggiato si muove appena.
      if (![...fingers.values()].some((g) => g.moved)) return;
      if (fingers.size === 1) {
        // Un dito scorre la pagina (di lato solo se è zoomata: alla misura di partenza la tiene ferma clamp).
        setCam({ ...cam, x: cam.x + at.x - prev.x, y: cam.y + at.y - prev.y });
      } else if (fingers.size === 2) {
        const [a1, b1] = [...fingers.values()].map((g) => g.at);
        setCam(pinch(cam, before[0], before[1], a1, b1, zoomRange(lay.w, viewport.w)));
      } else return;
      trail.push({ t: e.timeStamp, ...cam });
      while (e.timeStamp - trail[0].t > 100) trail.shift();
      return;
    }
    if (e.pointerType === 'pen' && e.buttons) penAt = e.timeStamp;
    if (gesture?.id !== e.pointerId) return;
    // La Pencil campiona a 240 Hz: gli eventi intermedi arrivano solo qui.
    const events = e.getCoalescedEvents?.() ?? [];
    for (const ev of events.length ? events : [e]) moveGesture(ev);
    if (gesture.kind === 'ink' && !gesture.straight) { watchHold(e); liveScribble(gesture, e.timeStamp); }
    // Dove Safari prevede la punta tra un istante: si disegna in punta, così l'inchiostro non resta indietro.
    // Non per l'evidenziatore (trasparente: dove la punta prevista si sovrappone sarebbe più scuro), né per la riga dritta.
    if (gesture.kind === 'ink') gesture.ahead = gesture.tool === 'pen' && !gesture.straight ? predicted(e, gesture) : undefined;
    schedule();
  });

  const onUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      if (!fingers.has(e.pointerId)) return;
      if (fingers.size === 1 && !gesture) fling(e.timeStamp); // alzato l'ultimo dito
      fingers.delete(e.pointerId);
      if (e.type === 'pointercancel' && session) session.moved = true;
      if (!fingers.size && session) {
        const t = session;
        session = null;
        if (!t.moved && !gesture && e.timeStamp - t.t < TAP_MS && t.last - t.t < TAP_TOGETHER_MS && t.t - penAt >= TAP_AFTER_PEN_MS) {
          // Detto a voce: se a farlo è stato il palmo, si vede subito perché è sparito un tratto.
          if (t.max === 2 && doc.canUndo) { undo(); note('Annullato'); }
          else if (t.max === 3 && doc.canRedo) { redo(); note('Ripetuto'); }
        }
      }
      return;
    }
    if (e.pointerType === 'pen') penAt = e.timeStamp;
    if (gesture?.id === e.pointerId) endGesture(e); // anche su pointercancel (es. Scribble): l'inchiostro già scritto resta
  };
  liveCanvas.addEventListener('pointerup', onUp);
  liveCanvas.addEventListener('pointercancel', onUp);

  // Rotella e trackpad del portatile: scorre; con Ctrl (o pinch del trackpad) zooma.
  liveCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const k = Math.exp(-e.deltaY * 0.01);
      const c = { x: e.clientX, y: e.clientY };
      setCam(pinch(cam, { x: c.x - 50, y: c.y }, { x: c.x + 50, y: c.y }, { x: c.x - 50 * k, y: c.y }, { x: c.x + 50 * k, y: c.y }, zoomRange(lay.w, viewport.w)));
    } else setCam({ ...cam, x: cam.x - e.deltaX, y: cam.y - e.deltaY });
  }, { passive: false });

  // Senza questi Safari scorre o zooma la pagina e Scribble ruba i tratti.
  for (const type of ['touchstart', 'touchmove'] as const) {
    liveCanvas.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  }
  const noGesture = (e: Event) => e.preventDefault();
  document.addEventListener('gesturestart', noGesture);

  // ---------- finestra ----------
  // Non con l'evento "resize": uscendo e rientrando nell'app, iPadOS cambia misura alla pagina senza mandarlo
  // (o prima di averla rifatta), e il canvas restava della misura vecchia, stirato: quadretti rettangolari
  // e inchiostro centimetri sopra o sotto la penna. Il canvas stesso dice quando cambia misura.
  function onResize() {
    const w = pageCanvas.clientWidth, h = pageCanvas.clientHeight;
    if (!w || !h) return; // nascosto
    cam = recenter(cam, viewport.w, viewport.h, w, h); // rotazione: resta al centro ciò che era al centro
    viewport = { w, h };
    resize(pageCtx);
    resize(liveCtx);
    setCam(cam);
  }
  const sizes = new ResizeObserver(onResize);
  sizes.observe(pageCanvas);
  const saveCam = () => prefs.set(`cam:${notebookId}`, cam);
  const onHide = () => { if (document.visibilityState === 'hidden') saveCam(); };
  document.addEventListener('visibilitychange', onHide);

  onResize();
  refresh();

  return () => {
    loaded = false;
    saveCam();
    stopGlide();
    cancelAnimationFrame(raf);
    sizes.disconnect();
    document.removeEventListener('visibilitychange', onHide);
    document.removeEventListener('gesturestart', noGesture);
    root.replaceChildren();
  };
}
