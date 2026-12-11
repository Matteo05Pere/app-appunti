import Dexie, { type EntityTable } from 'dexie';

export type Point = [x: number, y: number, pressure: number];
export type Tool = 'pen' | 'highlighter';
export type Background = 'blank' | 'lined' | 'grid' | 'dotted';

/** Coordinate in punti PDF, relative all'angolo in alto a sinistra della sua pagina. */
export interface Stroke {
  id: number;
  pageId: string;
  tool: Tool;
  color: string;
  size: number;
  points: Point[];
}

export interface PageRec {
  id: string;
  notebookId: string;
  index: number;
  w: number;
  h: number;
  /** Pagina di un PDF importato come sfondo (numerata da 1). */
  pdf?: { fileId: string; page: number };
}

export interface Notebook {
  id: string;
  folderId: string;
  title: string;
  color: string;
  background: Background;
  /** Carta scura: il nero si vede bianco. Assente nei quaderni creati prima della versione 3. */
  dark?: boolean;
  updatedAt: number;
}

export interface Folder { id: string; name: string }

/** Una penna o un evidenziatore preferito: colore e spessore insieme, come una penna vera sul tavolo. */
export interface Preset { id: string; tool: Tool; color: string; size: number; order: number }
export interface PdfFile { id: string; data: ArrayBuffer }

export const A4 = { w: 595, h: 842 };
/** folderId dei quaderni che non stanno in nessuna cartella (null non si può indicizzare). */
export const ROOT = '';
export const COVERS = ['#3a6ea5', '#c0392b', '#2e8b57', '#d68910', '#7d3c98', '#17a589', '#5d6d7e', '#1c1c1e'];

// Non crypto.randomUUID: manca fuori da HTTPS, e l'app si prova anche da http://<ip-del-portatile>.
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

export class NotesDB extends Dexie {
  strokes!: EntityTable<Stroke, 'id'>;
  pages!: EntityTable<PageRec, 'id'>;
  notebooks!: EntityTable<Notebook, 'id'>;
  folders!: EntityTable<Folder, 'id'>;
  pdfs!: EntityTable<PdfFile, 'id'>;
  presets!: EntityTable<Preset, 'id'>;

  constructor(name = 'appunti') {
    super(name);
    this.version(1).stores({ strokes: '++id, pageId' });
    this.version(2)
      .stores({ pages: 'id, notebookId', notebooks: 'id', folders: 'id', pdfs: 'id' })
      .upgrade(async (tx) => {
        // Fase 1: tratti senza strumento, su pagine senza quaderno. Diventano penna, in "Quaderno 1".
        const strokes = tx.table('strokes');
        await strokes.toCollection().modify((s) => { s.tool ??= 'pen'; });
        const pageIds = (await strokes.orderBy('pageId').uniqueKeys()) as string[];
        if (!pageIds.length) return;
        const notebookId = newId();
        await tx.table('notebooks').add({
          id: notebookId, folderId: ROOT, title: 'Quaderno 1', color: COVERS[0], background: 'grid', updatedAt: Date.now(),
        } satisfies Notebook);
        await tx.table('pages').bulkAdd(pageIds.map((id, index): PageRec => ({ id, notebookId, index, ...A4 })));
      });
    // v3: penne preferite (create la prima volta che servono, vedi loadPresets) e carta scura (campo facoltativo).
    this.version(3).stores({ presets: 'id' });
    // v4 (11 dic): nella barra tre penne e tre evidenziatori, quelli di partenza (vedi loadPresets); le altre si riaggiungono col "+".
    this.version(4).stores({}).upgrade((tx) => tx.table('presets').clear());
  }
}

export const SIZE_RANGE: Record<Tool, { min: number; max: number; step: number }> = {
  pen: { min: 1, max: 10, step: 0.5 },
  highlighter: { min: 6, max: 36, step: 1 },
};

const DEFAULT_PRESETS: Omit<Preset, 'id' | 'order'>[] = [
  { tool: 'pen', color: '#1c1c1e', size: 3 }, { tool: 'pen', color: '#188038', size: 3 }, { tool: 'pen', color: '#d93025', size: 3 },
  { tool: 'highlighter', color: '#ffe94d', size: 16 }, { tool: 'highlighter', color: '#7ee081', size: 16 },
  { tool: 'highlighter', color: '#ff8fc7', size: 16 },
];

/** Le penne preferite in ordine; se per uno strumento non ce n'è nessuna, si rimettono quelle di partenza. */
export async function loadPresets(db: NotesDB): Promise<Preset[]> {
  return db.transaction('rw', db.presets, async () => {
    const all = await db.presets.orderBy('id').toArray();
    for (const tool of ['pen', 'highlighter'] as const) {
      if (all.some((p) => p.tool === tool)) continue;
      const first = Math.max(-1, ...all.map((p) => p.order)) + 1; // in coda, con un ordine che nessun'altra ha
      const seeded = DEFAULT_PRESETS.filter((p) => p.tool === tool).map((p, i) => ({ ...p, id: newId(), order: first + i }));
      await db.presets.bulkAdd(seeded);
      all.push(...seeded);
    }
    return all.sort((a, b) => a.order - b.order);
  });
}

export async function createNotebook(
  db: NotesDB,
  fields: Pick<Notebook, 'title' | 'color' | 'background' | 'folderId' | 'dark'>,
  pages: Omit<PageRec, 'id' | 'notebookId' | 'index'>[] = [A4],
): Promise<string> {
  const id = newId();
  await db.transaction('rw', db.notebooks, db.pages, async () => {
    await db.notebooks.add({ ...fields, id, updatedAt: Date.now() });
    await db.pages.bulkAdd(pages.map((p, index) => ({ ...p, id: newId(), notebookId: id, index })));
  });
  return id;
}

/** Elimina il quaderno con pagine, tratti e PDF che nessun altro quaderno usa. */
export async function deleteNotebook(db: NotesDB, id: string) {
  await db.transaction('rw', [db.notebooks, db.pages, db.strokes, db.pdfs], async () => {
    const pages = await db.pages.where('notebookId').equals(id).toArray();
    await db.strokes.where('pageId').anyOf(pages.map((p) => p.id)).delete();
    await db.pages.bulkDelete(pages.map((p) => p.id));
    await db.notebooks.delete(id);
    // Anche i PDF rimasti senza pagine (tutte le slide eliminate una per una) si tolgono qui.
    const used = new Set((await db.pages.toArray()).flatMap((p) => (p.pdf ? [p.pdf.fileId] : [])));
    await db.pdfs.bulkDelete((await db.pdfs.toCollection().primaryKeys()).filter((id) => !used.has(id)));
  });
}

/** Elimina la cartella; i quaderni che conteneva tornano fuori, non si perdono. */
export async function deleteFolder(db: NotesDB, id: string) {
  await db.transaction('rw', db.folders, db.notebooks, async () => {
    await db.notebooks.filter((n) => n.folderId === id).modify({ folderId: ROOT });
    await db.folders.delete(id);
  });
}
