import 'fake-indexeddb/auto';
import { afterEach, expect, test } from 'vitest';
import { NotesDB, Page, type Point } from './store';

const dbs: NotesDB[] = [];
let n = 0;
const name = () => `test-${n++}`;
const open = (dbName: string) => { const db = new NotesDB(dbName); dbs.push(db); return db; };
afterEach(async () => { await Promise.all(dbs.splice(0).map((db) => db.delete())); });

const pen = (points: Point[]) => ({ color: '#000', size: 3, points });
const pts = (seed: number): Point[] => [[seed, seed + 0.5, 0.123], [seed + 1.25, seed + 2, 0.987]];

/** Simula la chiusura dell'app: chiude il database e ne apre una nuova istanza. */
async function reopen(page: Page, dbName: string) {
  await page.saved;
  dbs.at(-1)!.close();
  const again = new Page(open(dbName), page.id);
  await again.load();
  return again;
}

test('i tratti sopravvivono alla chiusura, con punti, pressione e ordine identici', async () => {
  const dbName = name();
  const page = new Page(open(dbName), 'p1');
  await page.load();
  page.add(pen(pts(1)));
  page.add(pen(pts(2)));
  page.add(pen(pts(3)));

  const again = await reopen(page, dbName);
  expect(again.strokes.map((s) => s.points)).toEqual([pts(1), pts(2), pts(3)]);
  expect(again.strokes[0]).toMatchObject({ color: '#000', size: 3, pageId: 'p1' });
});

test('le pagine non si mescolano', async () => {
  const db = open(name());
  const a = new Page(db, 'a');
  const b = new Page(db, 'b');
  a.add(pen(pts(1)));
  b.add(pen(pts(2)));
  await Promise.all([a.saved, b.saved]);
  const a2 = new Page(db, 'a');
  await a2.load();
  expect(a2.strokes.map((s) => s.points)).toEqual([pts(1)]);
});

test('annulla subito dopo un tratto lo cancella anche dal database', async () => {
  const dbName = name();
  const page = new Page(open(dbName), 'p1');
  page.add(pen(pts(1)));
  page.add(pen(pts(2)));
  page.undo(); // prima che la scrittura del tratto sia finita
  expect(page.strokes).toHaveLength(1);

  const again = await reopen(page, dbName);
  expect(again.strokes.map((s) => s.points)).toEqual([pts(1)]);
});

test('ripeti rimette il tratto al suo posto, anche dopo la riapertura', async () => {
  const dbName = name();
  const page = new Page(open(dbName), 'p1');
  page.add(pen(pts(1)));
  page.add(pen(pts(2)));
  page.undo();
  page.undo();
  page.redo();
  page.redo();
  expect(page.canRedo).toBe(false);

  const again = await reopen(page, dbName);
  expect(again.strokes.map((s) => s.points)).toEqual([pts(1), pts(2)]);
});

test('un tratto nuovo svuota "ripeti"', async () => {
  const page = new Page(open(name()), 'p1');
  page.add(pen(pts(1)));
  page.undo();
  expect(page.canRedo).toBe(true);
  page.add(pen(pts(2)));
  expect(page.canRedo).toBe(false);
  page.redo();
  expect(page.strokes.map((s) => s.points)).toEqual([pts(2)]);
});

test('dopo la riapertura si possono annullare i tratti salvati', async () => {
  const dbName = name();
  const page = new Page(open(dbName), 'p1');
  page.add(pen(pts(1)));
  const again = await reopen(page, dbName);
  again.undo();
  const third = await reopen(again, dbName);
  expect(third.strokes).toEqual([]);
});

test('un errore di scrittura viene segnalato, non perso in silenzio', async () => {
  const db = open(name());
  const errors: unknown[] = [];
  const page = new Page(db, 'p1', (e) => errors.push(e));
  db.close();
  page.add(pen(pts(1)));
  await page.saved;
  expect(errors).toHaveLength(1);
});
