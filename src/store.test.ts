import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, expect, test } from 'vitest';
import { Doc } from './doc';
import { A4, NotesDB, ROOT, createNotebook, deleteFolder, deleteNotebook, loadPresets, type Point, type Stroke } from './store';

const dbs: NotesDB[] = [];
let n = 0;
const name = () => `test-${n++}`;
const open = (dbName = name()) => { const db = new NotesDB(dbName); dbs.push(db); return db; };
afterEach(async () => { await Promise.all(dbs.splice(0).map((db) => db.delete())); });

const pts = (seed: number): Point[] => [[seed, seed + 0.5, 0.123], [seed + 1.25, seed + 2, 0.987]];
const notebook = (db: NotesDB, pages?: { w: number; h: number }[]) =>
  createNotebook(db, { title: 'Analisi', color: '#000', background: 'grid', folderId: ROOT }, pages);

function ink(doc: Doc, pageIndex: number, seed: number): Stroke {
  const s: Stroke = { id: doc.newStrokeId(), pageId: doc.pages[pageIndex].id, tool: 'pen', color: '#000', size: 3, points: pts(seed) };
  doc.commit({ before: [], after: [s] });
  return s;
}

/** Simula la chiusura dell'app: aspetta le scritture, chiude il database, lo riapre. */
async function reopen(doc: Doc) {
  await doc.saved;
  doc.db.close();
  return (await Doc.open(open(doc.db.name), doc.notebook.id))!;
}
const pointsOf = (doc: Doc, pageIndex = 0) => doc.strokes.get(doc.pages[pageIndex].id)!.map((s) => s.points);

test('migrazione dalla Fase 1: la pagina esistente diventa "Quaderno 1" con i tratti a penna', async () => {
  const dbName = name();
  const v1 = new Dexie(dbName);
  v1.version(1).stores({ strokes: '++id, pageId' });
  await v1.table('strokes').bulkAdd([
    { pageId: 'pagina-1', color: '#000', size: 3, points: pts(1) },
    { pageId: 'pagina-1', color: '#000', size: 3, points: pts(2) },
  ]);
  v1.close();

  const db = open(dbName);
  const [nb] = await db.notebooks.toArray();
  expect(nb).toMatchObject({ title: 'Quaderno 1', folderId: ROOT, background: 'grid' });
  const doc = (await Doc.open(db, nb.id))!;
  expect(doc.pages).toMatchObject([{ id: 'pagina-1', index: 0, ...A4 }]);
  expect(pointsOf(doc)).toEqual([pts(1), pts(2)]);
  expect(doc.strokes.get('pagina-1')!.every((s) => s.tool === 'pen')).toBe(true);
});

test('migrazione di un database vuoto: nessun quaderno inventato', async () => {
  const dbName = name();
  const v1 = new Dexie(dbName);
  v1.version(1).stores({ strokes: '++id, pageId' });
  await v1.open();
  v1.close();
  expect(await open(dbName).notebooks.count()).toBe(0);
});

test('i tratti sopravvivono alla chiusura, con punti, pressione e ordine identici', async () => {
  const db = open();
  const doc = (await Doc.open(db, await notebook(db)))!;
  ink(doc, 0, 1);
  ink(doc, 0, 2);
  ink(doc, 0, 3);
  const again = await reopen(doc);
  expect(pointsOf(again)).toEqual([pts(1), pts(2), pts(3)]);
});

test('la gomma si annulla e il tratto torna al suo posto, anche sotto i tratti più recenti', async () => {
  const db = open();
  const doc = (await Doc.open(db, await notebook(db)))!;
  ink(doc, 0, 1);
  const middle = ink(doc, 0, 2);
  ink(doc, 0, 3);
  doc.commit({ before: [middle], after: [] });
  expect(pointsOf(doc)).toEqual([pts(1), pts(3)]);
  doc.undo();
  expect(pointsOf(doc)).toEqual([pts(1), pts(2), pts(3)]);
  expect(pointsOf(await reopen(doc))).toEqual([pts(1), pts(2), pts(3)]);
});

test('il lazo cambia i punti tenendo l\'id; annulla rimette quelli vecchi, anche nel database', async () => {
  const db = open();
  const doc = (await Doc.open(db, await notebook(db)))!;
  const s = ink(doc, 0, 1);
  const moved = { ...s, color: '#f00', points: pts(50) };
  doc.commit({ before: [s], after: [moved] });
  expect((await reopen(doc)).strokes.get(s.pageId)).toEqual([moved]);

  const doc2 = (await Doc.open(open(doc.db.name), doc.notebook.id))!;
  const recolored = { ...moved, color: '#00f' };
  doc2.commit({ before: [moved], after: [recolored] });
  doc2.undo();
  expect(doc2.strokes.get(s.pageId)).toEqual([moved]);
  expect((await reopen(doc2)).strokes.get(s.pageId)).toEqual([moved]);
});

test('aggiungere una pagina si annulla, e la pagina sparisce anche dal database', async () => {
  const db = open();
  const doc = (await Doc.open(db, await notebook(db)))!;
  const page = { id: 'nuova', notebookId: doc.notebook.id, index: 1, ...A4 };
  doc.commit({ before: [], after: [], pageAdded: page });
  ink(doc, 1, 7);
  expect((await reopen(doc)).pages.map((p) => p.id)).toEqual([doc.pages[0].id, 'nuova']);

  const doc2 = (await Doc.open(open(doc.db.name), doc.notebook.id))!;
  const page2 = { ...page, id: 'altra', index: 2 };
  doc2.commit({ before: [], after: [], pageAdded: page2 });
  doc2.undo();
  expect(doc2.pages).toHaveLength(2);
  expect((await reopen(doc2)).pages).toHaveLength(2);
});

test('il tratto che fa aggiungere la pagina in fondo si annulla insieme alla pagina', async () => {
  const db = open();
  const doc = (await Doc.open(db, await notebook(db)))!;
  const first = doc.pages[0].id;
  const s: Stroke = { id: doc.newStrokeId(), pageId: first, tool: 'pen', color: '#000', size: 3, points: pts(1) };
  doc.commit({ before: [], after: [s], pageAdded: { id: 'sotto', notebookId: doc.notebook.id, index: 1, ...A4 } });
  expect(doc.pages.map((p) => p.id)).toEqual([first, 'sotto']);

  doc.undo(); // un solo annulla toglie tratto e pagina
  expect(doc.pages.map((p) => p.id)).toEqual([first]);
  expect(doc.strokesOn(first)).toEqual([]);
  await doc.saved;
  expect(await db.pages.get('sotto')).toBeUndefined();
  expect(await db.strokes.count()).toBe(0);

  doc.redo();
  const again = await reopen(doc);
  expect(again.pages.map((p) => p.id)).toEqual([first, 'sotto']);
  expect(again.strokesOn(first)).toEqual([s]);
});

test('una pagina inserita a metà resta a metà; eliminarla si annulla con i suoi tratti', async () => {
  const db = open();
  const doc = (await Doc.open(db, await notebook(db, [A4, A4])))!;
  const [a, b] = doc.pages.map((p) => p.id);
  doc.commit({ before: [], after: [], pageAdded: { id: 'mezzo', notebookId: doc.notebook.id, index: 0.5, ...A4 } });
  expect(doc.pages.map((p) => p.id)).toEqual([a, 'mezzo', b]);
  ink(doc, 1, 1);
  ink(doc, 1, 2);

  const doc2 = await reopen(doc);
  expect(doc2.pages.map((p) => p.id)).toEqual([a, 'mezzo', b]);
  const strokes = [...doc2.strokesOn('mezzo')];
  expect(strokes).toHaveLength(2);

  doc2.commit({ before: [...strokes], after: [], pageRemoved: doc2.pages[1] });
  expect(doc2.pages.map((p) => p.id)).toEqual([a, b]);
  await doc2.saved;
  expect(await doc2.db.pages.get('mezzo')).toBeUndefined();
  expect(await doc2.db.strokes.where('pageId').equals('mezzo').count()).toBe(0);

  doc2.undo();
  const doc3 = await reopen(doc2);
  expect(doc3.pages.map((p) => p.id)).toEqual([a, 'mezzo', b]);
  expect(doc3.strokesOn('mezzo')).toEqual(strokes);
});

test('migrazione alla v3: i quaderni restano e le penne preferite si creano una volta sola', async () => {
  const dbName = name();
  const v2 = new Dexie(dbName);
  v2.version(1).stores({ strokes: '++id, pageId' });
  v2.version(2).stores({ pages: 'id, notebookId', notebooks: 'id', folders: 'id', pdfs: 'id' });
  await v2.table('notebooks').add({ id: 'n', folderId: ROOT, title: 'Vecchio', color: '#000', background: 'lined', updatedAt: 1 });
  v2.close();

  const db = open(dbName);
  const presets = await loadPresets(db);
  expect(db.verno).toBe(4);
  expect(await db.notebooks.get('n')).toEqual({ id: 'n', folderId: ROOT, title: 'Vecchio', color: '#000', background: 'lined', updatedAt: 1 });
  const of = (list: typeof presets, tool: string) => list.filter((p) => p.tool === tool);
  expect(of(presets, 'pen').map((p) => p.color)).toEqual(['#1c1c1e', '#188038', '#d93025']);
  expect(of(presets, 'highlighter').map((p) => p.color)).toEqual(['#ffe94d', '#7ee081', '#ff8fc7']);
  expect(await loadPresets(db)).toEqual(presets); // la seconda volta non ne aggiunge

  // Senza penne (la barra ne tiene sempre una, ma il database può arrivare così da fuori): tornano quelle di partenza.
  await db.presets.bulkDelete(of(presets, 'pen').map((p) => p.id));
  const again = await loadPresets(db);
  expect(of(again, 'pen').map((p) => p.color)).toEqual(['#1c1c1e', '#188038', '#d93025']);
  expect(of(again, 'highlighter')).toEqual(of(presets, 'highlighter'));
});

test('migrazione alla v4: nella barra restano tre penne e tre evidenziatori, i quaderni non si toccano', async () => {
  const dbName = name();
  const v3 = new Dexie(dbName);
  v3.version(1).stores({ strokes: '++id, pageId' });
  v3.version(2).stores({ pages: 'id, notebookId', notebooks: 'id', folders: 'id', pdfs: 'id' });
  v3.version(3).stores({ presets: 'id' });
  const colors = ['#1c1c1e', '#1f4e9c', '#d93025', '#188038', '#7d3c98', '#e67e22'];
  await v3.table('presets').bulkAdd(colors.map((color, i) => ({ id: `p${i}`, tool: 'pen', color, size: 3, order: i })));
  await v3.table('presets').add({ id: 'h', tool: 'highlighter', color: '#00ffff', size: 20, order: 9 });
  await v3.table('strokes').add({ pageId: 'pg', tool: 'pen', color: '#7d3c98', size: 3, points: [[1, 2, 0.5]] });
  v3.close();

  const db = open(dbName);
  const presets = await loadPresets(db);
  expect(db.verno).toBe(4);
  expect(presets.filter((p) => p.tool === 'pen').map((p) => p.color)).toEqual(['#1c1c1e', '#188038', '#d93025']);
  expect(presets.filter((p) => p.tool === 'highlighter').map((p) => p.color)).toEqual(['#ffe94d', '#7ee081', '#ff8fc7']);
  expect(await db.strokes.count()).toBe(1);
});

test('annulla subito dopo un tratto lo cancella anche dal database', async () => {
  const db = open();
  const doc = (await Doc.open(db, await notebook(db)))!;
  ink(doc, 0, 1);
  ink(doc, 0, 2);
  doc.undo(); // prima che la scrittura del tratto sia finita
  expect(pointsOf(await reopen(doc))).toEqual([pts(1)]);
});

test('un tratto nuovo svuota "ripeti"', async () => {
  const db = open();
  const doc = (await Doc.open(db, await notebook(db)))!;
  ink(doc, 0, 1);
  doc.undo();
  expect(doc.canRedo).toBe(true);
  ink(doc, 0, 2);
  expect(doc.canRedo).toBe(false);
});

test('i quaderni non si mescolano e gli id dei tratti non si ripetono', async () => {
  const db = open();
  const a = (await Doc.open(db, await notebook(db)))!;
  ink(a, 0, 1);
  await a.saved;
  const b = (await Doc.open(db, await notebook(db)))!;
  const s = ink(b, 0, 2);
  await b.saved;
  expect(s.id).toBeGreaterThan(a.strokes.get(a.pages[0].id)![0].id);
  expect(pointsOf((await Doc.open(db, a.notebook.id))!)).toEqual([pts(1)]);
});

test('un quaderno aperto mentre l\'altro sta ancora salvando non riusa gli stessi id', async () => {
  const db = open();
  const a = (await Doc.open(db, await notebook(db)))!;
  const first = ink(a, 0, 1); // non ancora scritto nel database
  const b = (await Doc.open(db, await notebook(db)))!;
  const second = ink(b, 0, 2);
  expect(second.id).not.toBe(first.id);
  await Promise.all([a.saved, b.saved]);
  expect(await db.strokes.count()).toBe(2);
});

test('sfondo e titolo si salvano', async () => {
  const db = open();
  const doc = (await Doc.open(db, await notebook(db)))!;
  doc.update({ background: 'dotted', title: 'Fisica' });
  expect((await reopen(doc)).notebook).toMatchObject({ background: 'dotted', title: 'Fisica' });
});

test('eliminare un quaderno toglie pagine, tratti e il PDF solo se non serve ad altri', async () => {
  const db = open();
  await db.pdfs.bulkAdd([{ id: 'slide', data: new ArrayBuffer(4) }, { id: 'altro', data: new ArrayBuffer(4) }]);
  const keep = await notebook(db);
  const gone = await createNotebook(db, { title: 'x', color: '#000', background: 'blank', folderId: ROOT }, [
    { ...A4, pdf: { fileId: 'slide', page: 1 } },
    { ...A4, pdf: { fileId: 'altro', page: 1 } },
  ]);
  await createNotebook(db, { title: 'y', color: '#000', background: 'blank', folderId: ROOT }, [{ ...A4, pdf: { fileId: 'altro', page: 2 } }]);
  const doc = (await Doc.open(db, gone))!;
  ink(doc, 0, 1);
  await doc.saved;

  await deleteNotebook(db, gone);
  expect(await db.notebooks.get(gone)).toBeUndefined();
  expect(await db.pages.where('notebookId').equals(gone).count()).toBe(0);
  expect(await db.strokes.count()).toBe(0);
  expect((await db.pdfs.toArray()).map((p) => p.id)).toEqual(['altro']);
  expect(await db.notebooks.get(keep)).toBeDefined();
});

test('eliminare una cartella non elimina i quaderni: tornano fuori', async () => {
  const db = open();
  await db.folders.add({ id: 'f', name: 'Fisica' });
  const id = await createNotebook(db, { title: 'x', color: '#000', background: 'blank', folderId: 'f' });
  await deleteFolder(db, 'f');
  expect(await db.folders.count()).toBe(0);
  expect((await db.notebooks.get(id))!.folderId).toBe(ROOT);
});

test('un errore di scrittura viene segnalato, non perso in silenzio', async () => {
  const db = open();
  const errors: unknown[] = [];
  const doc = (await Doc.open(db, await notebook(db), (e) => errors.push(e)))!;
  db.close();
  ink(doc, 0, 1);
  await doc.saved;
  expect(errors).toHaveLength(1);
});
