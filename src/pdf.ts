import type { PDFDocumentLoadingTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { round } from './geometry';
import { COVERS, createNotebook, newId, type NotesDB, type PageRec } from './store';

// pdf.js pesa: si carica solo la prima volta che serve un PDF.
let lib: Promise<typeof import('pdfjs-dist')> | undefined;
const pdfjs = () =>
  (lib ??= import('pdfjs-dist').then((m) => { m.GlobalWorkerOptions.workerSrc = workerUrl; return m; }));

// pdf.js trasferisce i byte al worker e li svuota: gli si passa sempre una copia.
const load = async (data: ArrayBuffer) => (await pdfjs()).getDocument({ data: new Uint8Array(data.slice(0)) });

/** Il PDF diventa un quaderno: una pagina per pagina del PDF, della stessa misura. */
export async function importPdf(db: NotesDB, file: File, folderId: string): Promise<string> {
  const data = await file.arrayBuffer();
  const task = await load(data);
  const pdf = await task.promise;
  const fileId = newId();
  const pages: Omit<PageRec, 'id' | 'notebookId' | 'index'>[] = [];
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
      pages.push({ w: round(vp.width), h: round(vp.height), pdf: { fileId, page: i } });
    }
  } finally {
    await task.destroy();
  }
  const title = file.name.replace(/\.pdf$/i, '') || 'PDF importato';
  return db.transaction('rw', db.pdfs, db.notebooks, db.pages, async () => {
    await db.pdfs.add({ id: fileId, data });
    return createNotebook(db, { title, color: COVERS[1], background: 'blank', folderId }, pages);
  });
}

// ---------- sfondi delle pagine PDF ----------

const opened = new Map<string, Promise<PDFDocumentLoadingTask>>();
async function openFile(db: NotesDB, fileId: string) {
  let t = opened.get(fileId);
  if (!t) {
    t = db.pdfs.get(fileId).then((f) => {
      if (!f) throw new Error('PDF non trovato nel database');
      return load(f.data);
    });
    opened.set(fileId, t);
    t.catch(() => opened.delete(fileId));
  }
  return (await t).promise;
}

// shortcut: al massimo 3 pixel per punto e 8 milioni di pixel per pagina (iOS rifiuta canvas oltre 16,7 MP,
// e Safari ha poca memoria per i canvas); oltre lo zoom 3× le slide sono un po' sfocate.
const MAX_PIXELS_PER_POINT = 3;
const MAX_PIXELS = 8e6;
const MAX_CACHED = 6;
const RETRY_MS = 10_000;
interface Bitmap { canvas: HTMLCanvasElement; scale: number; used: number }
interface Request { db: NotesDB; page: PageRec; scale: number; at: number; onReady: () => void }
const cache = new Map<string, Bitmap>();
const pending = new Map<string, Request>();
const failed = new Map<string, number>(); // pagina → quando è fallita: si riprova dopo RETRY_MS
let pumping = false;
let generation = 0; // cambia a ogni releasePdfs(): i disegni ancora in corso si buttano

/** L'immagine migliore che c'è già (anche a bassa risoluzione); intanto prepara quella giusta e poi chiama onReady. */
export function pdfImage(db: NotesDB, page: PageRec, pixelsPerPoint: number, onReady: () => void): CanvasImageSource | undefined {
  const want = Math.min(MAX_PIXELS_PER_POINT, Math.ceil(pixelsPerPoint * 2) / 2, Math.sqrt(MAX_PIXELS / (page.w * page.h)));
  const have = cache.get(page.id);
  if (have) have.used = performance.now();
  if ((!have || have.scale < want) && !(performance.now() - (failed.get(page.id) ?? -Infinity) < RETRY_MS)) {
    pending.set(page.id, { db, page, scale: want, at: performance.now(), onReady });
    void pump();
  }
  return have?.canvas;
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (pending.size) {
      // Prima la pagina chiesta per ultima; quelle passate di corsa durante lo scorrimento si saltano.
      const next = [...pending.values()].reduce((a, b) => (b.at > a.at ? b : a));
      pending.delete(next.page.id);
      if (performance.now() - next.at > 1000) continue;
      const gen = generation;
      try {
        const canvas = await renderPage(next.db, next.page, next.scale);
        if (gen !== generation) { free(canvas); continue; }
        failed.delete(next.page.id);
        if (cache.size >= MAX_CACHED && !cache.has(next.page.id)) evictOldest();
        free(cache.get(next.page.id)?.canvas);
        cache.set(next.page.id, { canvas, scale: next.scale, used: performance.now() });
      } catch (e) {
        console.error(e);
        if (gen === generation) failed.set(next.page.id, performance.now());
      }
      if (gen === generation) next.onReady();
    }
  } finally {
    pumping = false;
  }
}

async function renderPage(db: NotesDB, page: PageRec, scale: number) {
  const pdf = await openFile(db, page.pdf!.fileId);
  const p = await pdf.getPage(page.pdf!.page);
  const viewport = p.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await p.render({ canvas, viewport }).promise;
  p.cleanup();
  return canvas;
}

/** Chiuso il quaderno: libera immagini e PDF aperti (su iPad la memoria è poca). */
export function releasePdfs() {
  generation++;
  for (const b of cache.values()) free(b.canvas);
  cache.clear();
  pending.clear();
  failed.clear();
  for (const t of opened.values()) t.then((task) => task.destroy(), () => {});
  opened.clear();
}

/** La pagina come immagine PNG: per l'export delle slide protette, che pdf-lib non sa copiare. */
export async function pagePng(db: NotesDB, page: PageRec): Promise<Uint8Array> {
  const canvas = await renderPage(db, page, Math.min(2, Math.sqrt(MAX_PIXELS / (page.w * page.h))));
  try {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) throw new Error('Impossibile convertire la pagina in immagine');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    free(canvas);
  }
}

function evictOldest() {
  const [id, oldest] = [...cache.entries()].reduce((a, b) => (b[1].used < a[1].used ? b : a));
  free(oldest.canvas);
  cache.delete(id);
}

// Safari libera la memoria di un canvas solo se lo si azzera.
function free(canvas?: HTMLCanvasElement) {
  if (canvas) canvas.width = canvas.height = 0;
}
