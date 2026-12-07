import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { ROOT, type Folder, type Notebook, type NotesDB, type PageRec, type Preset, type Stroke } from './store';

const FORMAT = 'appunti-backup';

interface Data {
  format: string; version: number; createdAt: string; folders: Folder[]; notebooks: Notebook[]; pages: PageRec[]; strokes: Stroke[];
  /** Dalla versione 3; nei backup più vecchi manca e si tengono le penne che ci sono. */
  presets?: Preset[];
}

// shortcut: il backup si costruisce tutto in memoria; con molti GB di PDF servirà uno zip a flusso.
/** Un file .zip: appunti.json con quaderni e tratti, e i PDF originali nella cartella pdf/. */
export async function makeBackup(db: NotesDB): Promise<Blob> {
  const tables = [db.folders, db.notebooks, db.pages, db.strokes, db.pdfs, db.presets];
  const [folders, notebooks, pages, strokes, pdfs, presets] = await db.transaction('r', tables, () =>
    Promise.all([db.folders.toArray(), db.notebooks.toArray(), db.pages.toArray(), db.strokes.toArray(), db.pdfs.toArray(), db.presets.toArray()]));
  const data: Data = { format: FORMAT, version: db.verno, createdAt: new Date().toISOString(), folders, notebooks, pages, strokes, presets };
  // Meglio scoprire adesso un dato rovinato che il giorno in cui serve ripristinare.
  check(data, new Set(pdfs.map((p) => p.id)), db.verno);
  const files: Zippable = { 'appunti.json': strToU8(JSON.stringify(data)) };
  for (const f of pdfs) files[`pdf/${f.id}.pdf`] = [new Uint8Array(f.data), { level: 0 }]; // i PDF sono già compressi
  return new Blob([zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}

/** Sostituisce tutto il contenuto con quello del backup. Prima controlla il file: se non va bene non tocca niente. */
export async function restoreBackup(db: NotesDB, file: Blob): Promise<number> {
  let zip: Record<string, Uint8Array>;
  try {
    zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new Error('Il file non è un backup di Appunti (non è uno zip valido).');
  }
  if (!zip['appunti.json']) throw new Error('Il file non è un backup di Appunti.');
  const data = JSON.parse(strFromU8(zip['appunti.json'])) as Data;
  const pdfs = Object.entries(zip)
    .filter(([name]) => name.startsWith('pdf/') && name.endsWith('.pdf'))
    .map(([name, bytes]) => ({ id: name.slice(4, -4), data: bytes.slice().buffer }));
  check(data, new Set(pdfs.map((p) => p.id)), db.verno);

  const tables = [db.folders, db.notebooks, db.pages, db.strokes, db.pdfs, db.presets];
  await db.transaction('rw', tables, async () => {
    await Promise.all(tables.filter((t) => t !== db.presets || data.presets).map((t) => t.clear()));
    if (data.presets) await db.presets.bulkAdd(data.presets);
    await db.folders.bulkAdd(data.folders);
    await db.notebooks.bulkAdd(data.notebooks);
    await db.pages.bulkAdd(data.pages);
    await db.strokes.bulkAdd(data.strokes);
    await db.pdfs.bulkAdd(pdfs);
  });
  return data.notebooks.length;
}

/** Il file arriva da fuori: si controlla la forma prima di scriverlo nel database. */
function check(d: Data, pdfIds: Set<string>, version: number) {
  const bad = (why: string) => { throw new Error(`Backup non valido: ${why}.`); };
  if (d?.format !== FORMAT) bad('formato sconosciuto');
  // Dalla 2 alla 3 cambiano solo campi facoltativi (carta scura, penne preferite): i backup della 2 vanno bene così.
  if (typeof d.version !== 'number' || d.version > version) bad('creato da una versione più recente dell\'app');
  if (d.version < 2) bad('creato da una versione più vecchia dell\'app');
  for (const k of ['folders', 'notebooks', 'pages', 'strokes'] as const) if (!Array.isArray(d[k])) bad(`manca "${k}"`);
  const str = (v: unknown) => typeof v === 'string';
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const folders = new Set(d.folders.map((f) => (str(f.id) && str(f.name) ? f.id : bad('cartella senza nome'))));
  const backgrounds = ['blank', 'lined', 'grid', 'dotted'];
  const notebooks = new Set(d.notebooks.map((n) =>
    str(n.id) && str(n.title) && str(n.color) && num(n.updatedAt) && backgrounds.includes(n.background) &&
    (n.dark === undefined || typeof n.dark === 'boolean') &&
    (n.folderId === ROOT || folders.has(n.folderId)) ? n.id : bad(`quaderno "${n.title}" incompleto`)));
  const pages = new Set(d.pages.map((p) =>
    str(p.id) && notebooks.has(p.notebookId) && num(p.index) && num(p.w) && num(p.h) &&
    (!p.pdf || (pdfIds.has(p.pdf.fileId) && num(p.pdf.page))) ? p.id : bad('pagina incompleta o PDF mancante')));
  const point = (p: unknown) => Array.isArray(p) && p.length === 3 && p.every(num);
  for (const s of d.strokes) {
    if (!num(s.id) || !pages.has(s.pageId) || !num(s.size) || !str(s.color) || (s.tool !== 'pen' && s.tool !== 'highlighter') ||
      !Array.isArray(s.points) || !s.points.length || !s.points.every(point)) bad('tratto incompleto');
  }
  if (d.presets !== undefined && (!Array.isArray(d.presets) || !d.presets.every((p) =>
    str(p.id) && str(p.color) && num(p.size) && num(p.order) && (p.tool === 'pen' || p.tool === 'highlighter')))) bad('penna preferita incompleta');
}
