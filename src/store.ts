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
  updatedAt: number;
}

export interface Folder { id: string; name: string }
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
  }
}

export async function createNotebook(
  db: NotesDB,
  fields: Pick<Notebook, 'title' | 'color' | 'background' | 'folderId'>,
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
    for (const fileId of new Set(pages.flatMap((p) => (p.pdf ? [p.pdf.fileId] : [])))) {
      const stillUsed = await db.pages.filter((p) => p.pdf?.fileId === fileId).count();
      if (!stillUsed) await db.pdfs.delete(fileId);
    }
  });
}

/** Elimina la cartella; i quaderni che conteneva tornano fuori, non si perdono. */
export async function deleteFolder(db: NotesDB, id: string) {
  await db.transaction('rw', db.folders, db.notebooks, async () => {
    await db.notebooks.filter((n) => n.folderId === id).modify({ folderId: ROOT });
    await db.folders.delete(id);
  });
}
