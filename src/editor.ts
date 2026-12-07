import { clamp, fitWidth, pinch, recenter, toPage, type Camera, type XY } from './camera';
import { Doc } from './doc';
import { bbox, lassoed, layout, pageAt, round, touches, transform, unionBox, type Placed } from './geometry';
import { strokeOutline } from './ink';
import { BACKGROUNDS } from './paper';
import { HANDLE_RADIUS, drawLive, drawPages, resize, selectionBox, type Live } from './render';
import { newId, type NotesDB, type PageRec, type Point, type Stroke, type Tool } from './store';
import { askText, h, iconButton, icons, prefs } from './ui';

type ToolName = 'pen' | 'highlighter' | 'eraser' | 'lasso';
type InkTool = Tool;

const PALETTE: Record<InkTool, { color: string; label: string }[]> = {
  pen: [
    { color: '#1c1c1e', label: 'Nero' }, { color: '#1f4e9c', label: 'Blu scuro' }, { color: '#2f80ed', label: 'Azzurro' },
    { color: '#d93025', label: 'Rosso' }, { color: '#188038', label: 'Verde' }, { color: '#e8710a', label: 'Arancione' },
    { color: '#8e24aa', label: 'Viola' }, { color: '#80868b', label: 'Grigio' },
  ],
  highlighter: [
    { color: '#ffe94d', label: 'Giallo' }, { color: '#7ee081', label: 'Verde' }, { color: '#ff8fc7', label: 'Rosa' },
    { color: '#7cc4ff', label: 'Azzurro' }, { color: '#ffb35c', label: 'Arancione' }, { color: '#c79bff', label: 'Viola' },
  ],
};
const SIZES: Record<InkTool, number[]> = { pen: [2, 3, 5], highlighter: [10, 16, 24] };
const TOOLS: { tool: ToolName; label: string }[] = [
  { tool: 'pen', label: 'Penna' }, { tool: 'highlighter', label: 'Evidenziatore' },
  { tool: 'eraser', label: 'Gomma' }, { tool: 'lasso', label: 'Lazo' },
];
const ERASER_PX = 12;

interface Settings { tool: ToolName; pen: { color: string; size: number }; highlighter: { color: string; size: number } }
const DEFAULTS: Settings = { tool: 'pen', pen: { color: '#1c1c1e', size: 3 }, highlighter: { color: '#ffe94d', size: 16 } };

export interface EditorHost {
  back(folderId: string): void;
  error(what: string, e: unknown): void;
  exportPdf(doc: Doc): void;
  /** Immagine della pagina PDF alla risoluzione chiesta (o una più bassa intanto); chiama onReady quando ce n'è una migliore. */
  pdfImage(db: NotesDB, page: PageRec, pixelsPerPoint: number, onReady: () => void): CanvasImageSource | undefined;
}

type Gesture =
  | { kind: 'ink'; id: number; q: Placed; points: Point[]; tool: InkTool; color: string; size: number }
  | { kind: 'erase'; id: number; erased: Stroke[]; at: XY }
  | { kind: 'lasso'; id: number; q: Placed; poly: XY[] }
  | { kind: 'drag'; id: number; mode: 'move' | 'scale'; from: XY; base: { dx: number; dy: number; k: number } };

type Selection = NonNullable<Live['selection']>;

/** Apre il quaderno in `root`; restituisce la funzione che chiude l'editor. */
export async function openEditor(root: HTMLElement, db: NotesDB, notebookId: string, host: EditorHost) {
  const doc = await Doc.open(db, notebookId, (e) => host.error('Salvataggio non riuscito', e));
  if (!doc) return undefined;

  const stored = prefs.get('tools') as Partial<Settings> | undefined;
  const settings: Settings = { ...DEFAULTS, ...stored };
  const saveSettings = () => prefs.set('tools', settings);

  // ---------- DOM ----------
  const pageCanvas = h('canvas', { class: 'layer' });
  const liveCanvas = h('canvas', { class: 'layer' });
  const pageCtx = pageCanvas.getContext('2d')!;
  const liveCtx = liveCanvas.getContext('2d', { desynchronized: true })!;
  const addPageBtn = h('button', { type: 'button', class: 'add-page' }, '+ Pagina');

  const backBtn = iconButton(icons.back, 'Torna alla libreria');
  const titleBtn = h('button', { type: 'button', class: 'title', title: 'Rinomina' }, doc.notebook.title);
  const toolBtns = TOOLS.map(({ tool, label }) => {
    const b = iconButton(icons[tool], label);
    b.addEventListener('click', () => setTool(tool));
    return b;
  });
  const colorBtn = h('button', { type: 'button', class: 'icon', 'aria-label': 'Colore', title: 'Colore' }, h('span', { class: 'dot' }));
  const sizeBtns = [0, 1, 2].map((i) => {
    const b = h('button', { type: 'button', class: 'icon', 'aria-label': ['Fine', 'Medio', 'Grosso'][i] }, h('span', { class: 'dot' }));
    b.addEventListener('click', () => {
      const tool = settings.tool as InkTool;
      settings[tool].size = SIZES[tool][i];
      saveSettings();
      refreshToolbar();
    });
    return b;
  });
  const undoBtn = iconButton(icons.undo, 'Annulla');
  const redoBtn = iconButton(icons.redo, 'Ripeti');
  const moreBtn = iconButton(icons.more, 'Altro');
  const inkGroup = h('div', { class: 'group' }, colorBtn, ...sizeBtns);
  const toolbar = h('header', { class: 'toolbar' },
    backBtn, titleBtn,
    h('div', { class: 'group' }, ...toolBtns), inkGroup,
    h('div', { class: 'group' }, undoBtn, redoBtn, moreBtn));

  const palette = h('div', { class: 'popover palette', hidden: '' });
  const bgBtns = BACKGROUNDS.map(({ value, label }) => {
    const b = h('button', { type: 'button', class: 'pill' }, label);
    b.addEventListener('click', () => { doc.setBackground(value); refreshToolbar(); schedule(true); });
    return [value, b] as const;
  });
  const exportBtn = h('button', { type: 'button', class: 'menu-item' }, 'Esporta PDF');
  const menu = h('div', { class: 'popover menu', hidden: '' },
    h('div', { class: 'label' }, 'Sfondo delle pagine'), h('div', { class: 'pills' }, ...bgBtns.map(([, b]) => b)), exportBtn);

  const selDelete = iconButton(icons.trash, 'Elimina selezione');
  const selbar = h('div', { class: 'selbar', hidden: '' });
  /** Selezione di soli evidenziatori: colori dell'evidenziatore; altrimenti quelli della penna, che cambiano solo i tratti a penna. */
  function fillSelbar(strokes: Stroke[]) {
    const tool: InkTool = strokes.every((s) => s.tool === 'highlighter') ? 'highlighter' : 'pen';
    selbar.replaceChildren(...PALETTE[tool].map(({ color, label }) => {
      const b = h('button', { type: 'button', class: 'swatch-btn', 'aria-label': label });
      b.style.setProperty('--c', color);
      b.addEventListener('click', () => recolorSelection(color, tool));
      return b;
    }), selDelete);
  }

  const editor = h('div', { class: 'editor' }, pageCanvas, liveCanvas, addPageBtn, selbar, toolbar, palette, menu);
  root.replaceChildren(editor);

  // ---------- stato ----------
  let lay = layout(doc.pages);
  let viewport = { w: innerWidth, h: innerHeight };
  const top = () => toolbar.getBoundingClientRect().bottom + 12;
  const savedCam = prefs.get(`cam:${notebookId}`) as Camera | undefined;
  let cam: Camera = savedCam && [savedCam.x, savedCam.y, savedCam.scale].every(Number.isFinite)
    ? savedCam : fitWidth(lay.w, innerWidth, top());
  let gesture: Gesture | null = null;
  let selection: Selection | null = null;
  const hidden = new Set<number>(); // tratti cancellati in corso o selezionati: non stanno sul canvas della pagina
  const fingers = new Map<number, XY>();
  let loaded = true;

  const setCam = (c: Camera) => { cam = clamp(c, lay.w, lay.h, viewport.w, viewport.h); schedule(true); };
  const docPoint = (e: { clientX: number; clientY: number }) => toPage(cam, { x: e.clientX, y: e.clientY });
  const local = (p: XY, q: Placed): XY => ({ x: p.x - q.x, y: p.y - q.y });
  const pointOf = (e: PointerEvent, q: Placed): Point => {
    const p = local(docPoint(e), q);
    return [round(p.x), round(p.y), Math.round(e.pressure * 1000) / 1000];
  };

  // ---------- disegno ----------
  let raf = 0;
  let pageDirty = true;
  function schedule(pageToo = false) {
    pageDirty ||= pageToo;
    raf ||= requestAnimationFrame(frame);
  }
  function frame() {
    raf = 0;
    if (pageDirty) {
      pageDirty = false;
      const tl = toPage(cam, { x: 0, y: 0 });
      drawPages(pageCtx, cam, {
        placed: lay.placed,
        view: { ...tl, w: viewport.w / cam.scale, h: viewport.h / cam.scale },
        background: doc!.notebook.background,
        strokesOf: (id) => doc!.strokes.get(id) ?? [],
        hidden,
        pdfImage: (page) => host.pdfImage(db, page, cam.scale * devicePixelRatio, () => schedule(true)),
      });
      const last = lay.placed.at(-1);
      const below = last ? last.y + last.page.h + 16 : 0;
      addPageBtn.style.transform = `translate(${cam.x + (lay.w / 2) * cam.scale}px, ${cam.y + below * cam.scale}px) translateX(-50%)`;
    }
    drawLive(liveCtx, cam, {
      ink: gesture?.kind === 'ink' ? gesture : undefined,
      lasso: gesture?.kind === 'lasso' ? gesture : undefined,
      selection: selection ?? undefined,
      eraser: gesture?.kind === 'erase' ? { at: gesture.at, r: ERASER_PX } : undefined,
    });
    placeSelbar();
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

  function refreshToolbar() {
    toolBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(TOOLS[i].tool === settings.tool)));
    const ink = settings.tool === 'pen' || settings.tool === 'highlighter';
    inkGroup.hidden = !ink;
    if (ink) {
      const tool = settings.tool as InkTool;
      colorBtn.querySelector<HTMLElement>('.dot')!.style.background = settings[tool].color;
      sizeBtns.forEach((b, i) => {
        const dot = b.querySelector<HTMLElement>('.dot')!;
        const px = 6 + i * 5;
        Object.assign(dot.style, { width: `${px}px`, height: `${px}px`, background: settings[tool].color });
        b.setAttribute('aria-pressed', String(SIZES[tool][i] === settings[tool].size));
      });
    }
    undoBtn.disabled = !doc!.canUndo;
    redoBtn.disabled = !doc!.canRedo;
    bgBtns.forEach(([value, b]) => b.setAttribute('aria-pressed', String(value === doc!.notebook.background)));
    titleBtn.textContent = doc!.notebook.title;
  }

  function setTool(tool: ToolName) {
    if (settings.tool === tool && tool !== 'eraser' && tool !== 'lasso') return openPopover(palette, colorBtn);
    settings.tool = tool;
    saveSettings();
    if (tool !== 'lasso') clearSelection();
    closePopovers();
    refreshToolbar();
  }

  // ---------- popover ----------
  function openPopover(pop: HTMLElement, anchor: HTMLElement) {
    const wasOpen = !pop.hidden;
    closePopovers();
    if (wasOpen) return;
    if (pop === palette) fillPalette();
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    pop.style.top = `${r.bottom + 6}px`;
    pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8))}px`;
  }
  const closePopovers = () => { palette.hidden = true; menu.hidden = true; };
  function fillPalette() {
    const tool = settings.tool as InkTool;
    palette.replaceChildren(...PALETTE[tool].map(({ color, label }) => {
      const b = h('button', { type: 'button', class: 'swatch-btn', 'aria-label': label, 'aria-pressed': String(color === settings[tool].color) });
      b.style.setProperty('--c', color);
      b.addEventListener('click', () => { settings[tool].color = color; saveSettings(); closePopovers(); refreshToolbar(); });
      return b;
    }));
  }

  // ---------- modifiche ----------
  function commit(op: Parameters<Doc['commit']>[0]) {
    doc!.commit(op);
    afterChange();
  }
  function afterChange() {
    lay = layout(doc!.pages);
    refreshToolbar();
    schedule(true);
  }

  function clearSelection() {
    if (!selection) return;
    selection = null;
    hidden.clear();
    schedule(true);
  }
  function select(q: Placed, strokes: Stroke[]) {
    hidden.clear();
    if (!strokes.length) return clearSelection();
    selection = { q, strokes, box: unionBox(strokes.map((s) => bbox(strokeOutline(s)))), dx: 0, dy: 0, k: 1 };
    fillSelbar(strokes);
    for (const s of strokes) hidden.add(s.id);
    schedule(true);
  }
  function recolorSelection(color: string, tool: InkTool) {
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

  function addPage() {
    const last = doc!.pages.at(-1)!;
    const page: PageRec = { id: newId(), notebookId, index: doc!.pages.length, w: last.w, h: last.h };
    commit({ before: [], after: [], page });
    const q = lay.placed.at(-1)!;
    setCam({ ...cam, y: top() - q.y * cam.scale });
  }

  // ---------- penna e mouse ----------
  function startGesture(e: PointerEvent) {
    const p = docPoint(e);
    const id = e.pointerId;
    if (settings.tool === 'pen' || settings.tool === 'highlighter') {
      const q = pageAt(lay.placed, p);
      if (!q) return;
      clearSelection();
      // Strumento, colore e spessore si fissano adesso: se durante il tratto si tocca la barra, il tratto non cambia.
      gesture = { kind: 'ink', id, q, points: [pointOf(e, q)], tool: settings.tool, ...settings[settings.tool] };
    } else if (settings.tool === 'eraser') {
      gesture = { kind: 'erase', id, erased: [], at: { x: e.clientX, y: e.clientY } };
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
      gesture = { kind: 'lasso', id, q, poly: [local(p, q)] };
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

  function moveGesture(e: PointerEvent) {
    const g = gesture!;
    if (g.kind === 'ink') g.points.push(pointOf(e, g.q));
    else if (g.kind === 'erase') erase(e);
    else if (g.kind === 'lasso') g.poly.push(local(docPoint(e), g.q));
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
    let hit = false;
    for (const s of doc!.strokes.get(q.page.id) ?? []) {
      if (!hidden.has(s.id) && touches(s, lp, ERASER_PX / cam.scale)) {
        hidden.add(s.id);
        g.erased.push(s);
        hit = true;
      }
    }
    if (hit) schedule(true);
  }

  function endGesture(e?: PointerEvent) {
    const g = gesture;
    if (!g) return;
    gesture = null;
    if (g.kind === 'ink') {
      if (e?.type === 'pointerup') {
        // L'ultimo campione: su pointerup la pressione vale 0, quindi si tiene quella del punto prima.
        const [x, y] = pointOf(e, g.q);
        const last = g.points.at(-1)!;
        if (x !== last[0] || y !== last[1]) g.points.push([x, y, last[2]]);
      }
      const { tool, color, size, points } = g;
      commit({ before: [], after: [{ id: doc!.newStrokeId(), pageId: g.q.page.id, tool, color, size, points }] });
    } else if (g.kind === 'erase') {
      hidden.clear();
      if (g.erased.length) commit({ before: g.erased, after: [] });
      else schedule();
    } else if (g.kind === 'lasso') {
      select(g.q, (doc!.strokes.get(g.q.page.id) ?? []).filter((s) => lassoed(s, g.poly)));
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

  // ---------- dita: spostare e zoomare ----------
  let glide = { vx: 0, vy: 0, t: 0, raf: 0 };
  const stopGlide = () => { cancelAnimationFrame(glide.raf); glide.raf = 0; };
  function startGlide() {
    if (Math.hypot(glide.vx, glide.vy) < 0.3) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = now - last;
      last = now;
      const decay = Math.pow(0.95, dt / 16);
      glide.vx *= decay;
      glide.vy *= decay;
      setCam({ ...cam, x: cam.x + glide.vx * dt, y: cam.y + glide.vy * dt });
      glide.raf = Math.hypot(glide.vx, glide.vy) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    glide.raf = requestAnimationFrame(step);
  }

  liveCanvas.addEventListener('pointerdown', (e) => {
    closePopovers();
    stopGlide();
    if (e.pointerType === 'touch') {
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      glide = { vx: 0, vy: 0, t: e.timeStamp, raf: 0 };
      return;
    }
    // Disegnano la Pencil e il mouse (prove dal portatile); il dito mai, così il palmo non lascia segni.
    if (!loaded || e.button !== 0 || (e.pointerType !== 'pen' && e.pointerType !== 'mouse')) return;
    endGesture(); // un gesto rimasto aperto non deve bloccare la penna
    startGesture(e);
  });

  liveCanvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      if (!fingers.has(e.pointerId)) return;
      const before = [...fingers.values()].slice(0, 2);
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size !== 2 || gesture) return; // mentre la Pencil scrive, palmo e dita non spostano la pagina
      const [a1, b1] = [...fingers.values()];
      const next = pinch(cam, before[0], before[1], a1, b1);
      const dt = Math.max(1, e.timeStamp - glide.t);
      glide = { vx: 0.7 * ((next.x - cam.x) / dt) + 0.3 * glide.vx, vy: 0.7 * ((next.y - cam.y) / dt) + 0.3 * glide.vy, t: e.timeStamp, raf: 0 };
      setCam(next);
      return;
    }
    if (gesture?.id !== e.pointerId) return;
    // La Pencil campiona a 240 Hz: gli eventi intermedi arrivano solo qui.
    const events = e.getCoalescedEvents?.() ?? [];
    for (const ev of events.length ? events : [e]) moveGesture(ev);
    schedule();
  });

  const onUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      if (fingers.size === 2 && fingers.has(e.pointerId) && !gesture && e.timeStamp - glide.t < 80) startGlide();
      fingers.delete(e.pointerId);
      return;
    }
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
      setCam(pinch(cam, { x: c.x - 50, y: c.y }, { x: c.x + 50, y: c.y }, { x: c.x - 50 * k, y: c.y }, { x: c.x + 50 * k, y: c.y }));
    } else setCam({ ...cam, x: cam.x - e.deltaX, y: cam.y - e.deltaY });
  }, { passive: false });

  // Senza questi Safari scorre o zooma la pagina e Scribble ruba i tratti.
  for (const type of ['touchstart', 'touchmove'] as const) {
    liveCanvas.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  }
  const noGesture = (e: Event) => e.preventDefault();
  document.addEventListener('gesturestart', noGesture);

  // ---------- pulsanti ----------
  backBtn.addEventListener('click', () => host.back(doc.notebook.folderId));
  titleBtn.addEventListener('click', async () => {
    const title = await askText('Nome del quaderno', doc.notebook.title);
    if (title) { doc.setTitle(title); refreshToolbar(); }
  });
  colorBtn.addEventListener('click', () => openPopover(palette, colorBtn));
  moreBtn.addEventListener('click', () => openPopover(menu, moreBtn));
  exportBtn.addEventListener('click', () => { closePopovers(); host.exportPdf(doc); });
  undoBtn.addEventListener('click', () => { endGesture(); clearSelection(); doc.undo(); afterChange(); });
  redoBtn.addEventListener('click', () => { endGesture(); clearSelection(); doc.redo(); afterChange(); });
  addPageBtn.addEventListener('click', addPage);

  // ---------- finestra ----------
  function onResize() {
    cam = recenter(cam, viewport.w, viewport.h, innerWidth, innerHeight); // rotazione: resta al centro ciò che era al centro
    viewport = { w: innerWidth, h: innerHeight };
    resize(pageCtx);
    resize(liveCtx);
    setCam(cam);
  }
  const saveCam = () => prefs.set(`cam:${notebookId}`, cam);
  const onHide = () => { if (document.visibilityState === 'hidden') saveCam(); };
  addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onHide);

  onResize();
  refreshToolbar();

  return () => {
    loaded = false;
    saveCam();
    stopGlide();
    cancelAnimationFrame(raf);
    removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onHide);
    document.removeEventListener('gesturestart', noGesture);
    root.replaceChildren();
  };
}
