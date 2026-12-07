import type { Notebook, NotesDB, PageRec, Stroke } from './store';

/**
 * Una modifica annullabile: toglie `before`, mette `after`.
 * Tratto nuovo: before=[], after=[s]. Gomma: before=[s], after=[]. Lazo: stessi id, punti nuovi.
 * `pageAdded`: pagina inserita; `pageRemoved`: pagina tolta (i suoi tratti stanno in `before`).
 */
export interface Op { before: Stroke[]; after: Stroke[]; pageAdded?: PageRec; pageRemoved?: PageRec }

// Contatore unico per tutta l'app: il quaderno appena chiuso può avere tratti non ancora scritti,
// e lastKey() non li vede. Così un quaderno aperto subito dopo non riusa i loro id.
let nextStrokeId = 1;

/** Un quaderno aperto: pagine e tratti in memoria, ogni modifica scritta subito su IndexedDB. */
export class Doc {
  readonly db: NotesDB;
  notebook: Notebook;
  /** In ordine di `index` (può essere frazionario: una pagina inserita sta a metà tra le vicine). */
  pages: PageRec[];
  /** Tratti per pagina, in ordine di id: è l'ordine in cui si disegnano. */
  strokes = new Map<string, Stroke[]>();
  // Le scritture vanno in coda: devono arrivare al database nell'ordine in cui le fa l'utente.
  saved: Promise<void> = Promise.resolve();
  private done: Op[] = [];
  private undone: Op[] = [];
  private onError: (e: unknown) => void;

  private constructor(db: NotesDB, notebook: Notebook, pages: PageRec[], strokes: Stroke[], onError: (e: unknown) => void) {
    this.db = db;
    this.notebook = notebook;
    this.pages = pages;
    this.onError = onError;
    for (const p of pages) this.strokes.set(p.id, []);
    for (const s of strokes) this.strokes.get(s.pageId)?.push(s);
  }

  // shortcut: carica tutti i tratti del quaderno insieme; se quaderni da centinaia di pagine diventano lenti, caricare per pagina visibile.
  static async open(db: NotesDB, notebookId: string, onError: (e: unknown) => void = console.error): Promise<Doc | undefined> {
    return db.transaction('r', db.notebooks, db.pages, db.strokes, async () => {
      const notebook = await db.notebooks.get(notebookId);
      if (!notebook) return undefined;
      const pages = await db.pages.where('notebookId').equals(notebookId).sortBy('index');
      const strokes = await db.strokes.where('pageId').anyOf(pages.map((p) => p.id)).sortBy('id');
      const lastId = (await db.strokes.orderBy('id').lastKey()) as number | undefined;
      nextStrokeId = Math.max(nextStrokeId, (lastId ?? 0) + 1);
      return new Doc(db, notebook, pages, strokes, onError);
    });
  }

  get canUndo() { return this.done.length > 0; }
  get canRedo() { return this.undone.length > 0; }

  /** Id per un tratto nuovo: crescente, così i tratti nuovi finiscono sopra. */
  newStrokeId() { return nextStrokeId++; }

  strokesOn(pageId: string): Stroke[] { return this.strokes.get(pageId) ?? []; }

  commit(op: Op) {
    this.apply(op, true);
    this.done.push(op);
    this.undone = [];
  }

  undo() {
    const op = this.done.pop();
    if (!op) return;
    this.apply(op, false);
    this.undone.push(op);
  }

  redo() {
    const op = this.undone.pop();
    if (!op) return;
    this.apply(op, true);
    this.done.push(op);
  }

  /** Titolo, sfondo, carta scura: non si annullano, si cambiano di nuovo. */
  update(fields: Partial<Pick<Notebook, 'title' | 'background' | 'dark'>>) {
    this.notebook = { ...this.notebook, ...fields };
    const id = this.notebook.id;
    this.queue(() => this.db.notebooks.update(id, fields));
  }

  private apply(op: Op, forward: boolean) {
    const [remove, add] = forward ? [op.before, op.after] : [op.after, op.before];
    const [pageIn, pageOut] = forward ? [op.pageAdded, op.pageRemoved] : [op.pageRemoved, op.pageAdded];
    if (pageIn) {
      const i = this.pages.findIndex((p) => p.index > pageIn.index);
      this.pages.splice(i < 0 ? this.pages.length : i, 0, pageIn);
      this.strokes.set(pageIn.id, []);
    }
    for (const s of remove) {
      const list = this.strokes.get(s.pageId)!;
      list.splice(list.findIndex((t) => t.id === s.id), 1);
    }
    for (const s of add) {
      const list = this.strokes.get(s.pageId)!;
      const i = list.findIndex((t) => t.id > s.id);
      list.splice(i < 0 ? list.length : i, 0, s);
    }
    if (pageOut) {
      this.pages.splice(this.pages.findIndex((p) => p.id === pageOut.id), 1);
      this.strokes.delete(pageOut.id);
    }

    const { db } = this;
    const notebookId = this.notebook.id;
    const addedIds = new Set(add.map((s) => s.id));
    const deleted = remove.map((s) => s.id).filter((id) => !addedIds.has(id));
    this.queue(() => db.transaction('rw', db.strokes, db.pages, db.notebooks, async () => {
      if (pageIn) await db.pages.put(pageIn);
      await db.strokes.bulkDelete(deleted);
      await db.strokes.bulkPut(add);
      if (pageOut) await db.pages.delete(pageOut.id);
      await db.notebooks.update(notebookId, { updatedAt: Date.now() });
    }));
  }

  private queue(fn: () => Promise<unknown>) {
    this.saved = this.saved.then(fn).then(() => {}, this.onError);
  }
}
