import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { afterEach, expect, test } from 'vitest';
import { makeBackup, restoreBackup } from './backup';
import { Doc } from './doc';
import { exportPdf } from './export-pdf';
import { A4, NotesDB, ROOT, createNotebook, loadPresets, type Stroke } from './store';

const dbs: NotesDB[] = [];
let n = 0;
const open = () => { const db = new NotesDB(`files-${n++}`); dbs.push(db); return db; };
afterEach(async () => { await Promise.all(dbs.splice(0).map((db) => db.delete())); });

async function slides() {
  const src = await PDFDocument.create();
  src.addPage([720, 405]);
  src.addPage([720, 405]);
  return (await src.save()).slice().buffer as ArrayBuffer;
}

/** Un quaderno con una pagina A4 a quadretti e due slide da PDF, con tratti di penna ed evidenziatore. */
async function sample(db: NotesDB) {
  await db.pdfs.add({ id: 'slide', data: await slides() });
  await db.folders.add({ id: 'f', name: 'Fisica' });
  const id = await createNotebook(db, { title: 'Lezione 1', color: '#000', background: 'grid', folderId: 'f' }, [
    A4, { w: 720, h: 405, pdf: { fileId: 'slide', page: 1 } }, { w: 720, h: 405, pdf: { fileId: 'slide', page: 2 } },
  ]);
  const doc = (await Doc.open(db, id))!;
  const stroke = (pageIndex: number, tool: Stroke['tool']): Stroke => ({
    id: doc.newStrokeId(), pageId: doc.pages[pageIndex].id, tool, color: '#d93025', size: tool === 'pen' ? 3 : 16,
    points: [[10, 10, 0.5], [60, 40, 0.7], [120, 30, 0.4]],
  });
  doc.commit({ before: [], after: [stroke(0, 'pen'), stroke(1, 'highlighter'), stroke(2, 'pen')] });
  await doc.saved;
  return doc;
}

test('export PDF: una pagina per pagina, con le misure giuste (anche da slide vuote)', async () => {
  const doc = await sample(open());
  const pdf = await PDFDocument.load(await (await exportPdf(doc)).arrayBuffer());
  expect(pdf.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([[595, 842], [720, 405], [720, 405]]);
  expect(pdf.getTitle()).toBe('Lezione 1');
});

test('export PDF: l\'ultima pagina vuota (quella che si aggiunge da sola) non si esporta', async () => {
  const db = open();
  const doc = (await Doc.open(db, await createNotebook(db, { title: 'x', color: '#000', background: 'grid', folderId: ROOT }, [A4, A4])))!;
  const pages = async () => (await PDFDocument.load(await (await exportPdf(doc)).arrayBuffer())).getPageCount();
  expect(await pages()).toBe(1);
  doc.commit({ before: [], after: [{ id: doc.newStrokeId(), pageId: doc.pages[1].id, tool: 'pen', color: '#000', size: 3, points: [[10, 10, 0.5]] }] });
  expect(await pages()).toBe(2);
});

test('backup e ripristino: tutto torna uguale, PDF compresi', async () => {
  const a = open();
  const doc = await sample(a);
  const zip = await makeBackup(a);

  const b = open();
  await createNotebook(b, { title: 'da sostituire', color: '#000', background: 'blank', folderId: ROOT });
  expect(await restoreBackup(b, zip)).toBe(1);

  for (const t of ['folders', 'notebooks', 'pages', 'strokes'] as const) {
    expect(await b[t].toArray()).toEqual(await a[t].toArray());
  }
  const pdf = (await b.pdfs.get('slide'))!;
  expect(new Uint8Array(pdf.data)).toEqual(new Uint8Array((await a.pdfs.get('slide'))!.data));
  const again = (await Doc.open(b, doc.notebook.id))!;
  expect(again.pages).toHaveLength(3);
});

test('il backup porta penne preferite e carta scura; uno della versione 2 si ripristina tenendo le penne che ci sono', async () => {
  const a = open();
  await sample(a);
  await a.notebooks.toCollection().modify({ dark: true });
  await loadPresets(a);
  const zip = await makeBackup(a);

  const b = open();
  await loadPresets(b); // altre penne, da sostituire
  await restoreBackup(b, zip);
  expect(await b.presets.toArray()).toEqual(await a.presets.toArray());
  expect((await b.notebooks.toArray()).map((n) => n.dark)).toEqual([true]);

  const old = {
    format: 'appunti-backup', version: 2, createdAt: '', folders: [], strokes: [],
    notebooks: [{ id: 'n', title: 'vecchio', folderId: ROOT, color: '#000', background: 'blank', updatedAt: 0 }],
    pages: [{ id: 'p', notebookId: 'n', index: 0, ...A4 }],
  };
  expect(await restoreBackup(b, new Blob([zipSync({ 'appunti.json': strToU8(JSON.stringify(old)) })]))).toBe(1);
  expect(await b.notebooks.toArray()).toEqual(old.notebooks);
  expect(await b.presets.toArray()).toEqual(await a.presets.toArray());
});

test('un file sbagliato non tocca niente', async () => {
  const db = open();
  const id = await createNotebook(db, { title: 'mio', color: '#000', background: 'blank', folderId: ROOT });
  const zip = (files: Record<string, string>) =>
    new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))]);

  await expect(restoreBackup(db, new Blob(['ciao']))).rejects.toThrow(/non è un backup/);
  await expect(restoreBackup(db, zip({ 'altro.txt': 'x' }))).rejects.toThrow(/non è un backup/);
  const base = { format: 'appunti-backup', version: 2, createdAt: '', folders: [], notebooks: [], pages: [], strokes: [] };
  await expect(restoreBackup(db, zip({ 'appunti.json': JSON.stringify({ ...base, version: 99 }) }))).rejects.toThrow(/più recente/);
  await expect(restoreBackup(db, zip({ 'appunti.json': JSON.stringify({
    ...base,
    notebooks: [{ id: 'n', title: 't', folderId: '', color: '#000', background: 'blank', updatedAt: 0 }],
    pages: [{ id: 'p', notebookId: 'n', index: 0, w: 1, h: 1, pdf: { fileId: 'manca', page: 1 } }],
  }) }))).rejects.toThrow(/PDF mancante/);

  expect((await db.notebooks.toArray()).map((n) => n.id)).toEqual([id]);
});

test('il backup si rifiuta subito se un dato è rovinato, invece di produrre un file che non si potrà ripristinare', async () => {
  const db = open();
  const doc = await sample(db);
  await db.strokes.add({ id: 999, pageId: doc.pages[0].id, tool: 'eraser', points: [[1, 1, 0.5]] } as unknown as Stroke);
  await expect(makeBackup(db)).rejects.toThrow(/tratto incompleto/);
});
