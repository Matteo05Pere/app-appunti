import Dexie, { type EntityTable } from 'dexie';

export type Point = [x: number, y: number, pressure: number];

export interface Stroke {
  id: number;
  pageId: string;
  color: string;
  size: number;
  points: Point[];
}

export class NotesDB extends Dexie {
  strokes!: EntityTable<Stroke, 'id'>;

  constructor(name = 'appunti') {
    super(name);
    this.version(1).stores({ strokes: '++id, pageId' });
  }
}

/** Una pagina: i tratti visibili in memoria, scritti subito su IndexedDB. */
export class Page {
  strokes: Stroke[] = [];
  private undone: Stroke[] = [];
  // Le scritture vanno in coda: un "annulla" subito dopo un tratto deve aspettare che il tratto abbia il suo id.
  saved: Promise<void> = Promise.resolve();

  private db: NotesDB;
  readonly id: string;
  private onError: (e: unknown) => void;

  constructor(db: NotesDB, id: string, onError: (e: unknown) => void = console.error) {
    this.db = db;
    this.id = id;
    this.onError = onError;
  }

  async load() {
    this.strokes = await this.db.strokes.where('pageId').equals(this.id).sortBy('id');
  }

  get canUndo() { return this.strokes.length > 0; }
  get canRedo() { return this.undone.length > 0; }

  add(s: Omit<Stroke, 'id' | 'pageId'>): Stroke {
    const stroke = { ...s, pageId: this.id } as Stroke;
    this.strokes.push(stroke);
    this.undone = [];
    this.queue(async () => { stroke.id = await this.db.strokes.add(stroke); });
    return stroke;
  }

  // shortcut: annulla toglie l'ultimo tratto della pagina (ci sono solo aggiunte); con la gomma servirà una pila di operazioni.
  undo() {
    const s = this.strokes.pop();
    if (!s) return;
    this.undone.push(s);
    this.queue(() => this.db.strokes.delete(s.id));
  }

  redo() {
    const s = this.undone.pop();
    if (!s) return;
    this.strokes.push(s);
    this.queue(async () => { await this.db.strokes.put(s); });
  }

  private queue(fn: () => Promise<unknown>) {
    this.saved = this.saved.then(fn).then(() => {}, this.onError);
  }
}
