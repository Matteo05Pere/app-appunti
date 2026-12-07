import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { Folder, Notebook, NotesDB, PageRec, Stroke } from './store';

const FORMAT = 'appunti-backup';
const VERSION = 2; // versione dello schema Dexie con cui è fatto il backup

interface Data { format: string; version: number; createdAt: string; folders: Folder[]; notebooks: Notebook[]; pages: PageRec[]; strokes: Stroke[] }

// shortcut: il backup si costruisce tutto in memoria; con molti GB di PDF servirà uno zip a flusso.
/** Un file .zip: appunti.json con quaderni e tratti, e i PDF originali nella cartella pdf/. */
export async function makeBackup(db: NotesDB): Promise<Blob> {
  const tables = [db.folders, db.notebooks, db.pages, db.strokes, db.pdfs];
  const [folders, notebooks, pages, strokes, pdfs] = await db.transaction('r', tables, () =>
    Promise.all([db.folders.toArray(), db.notebooks.toArray(), db.pages.toArray(), db.strokes.toArray(), db.pdfs.toArray()]));
  const data: Data = { format: FORMAT, version: VERSION, createdAt: new Date().toISOString(), folders, notebooks, pages, strokes };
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
  check(data, new Set(pdfs.map((p) => p.id)));

  const tables = [db.folders, db.notebooks, db.pages, db.strokes, db.pdfs];
  await db.transaction('rw', tables, async () => {
    await Promise.all(tables.map((t) => t.clear()));
    await db.folders.bulkAdd(data.folders);
    await db.notebooks.bulkAdd(data.notebooks);
    await db.pages.bulkAdd(data.pages);
    await db.strokes.bulkAdd(data.strokes);
    await db.pdfs.bulkAdd(pdfs);
  });
  return data.notebooks.length;
}

/** Il file arriva da fuori: si controlla la forma prima di scriverlo nel database. */
function check(d: Data, pdfIds: Set<string>) {
  const bad = (why: string) => { throw new Error(`Backup non valido: ${why}.`); };
  if (d?.format !== FORMAT) bad('formato sconosciuto');
  if (typeof d.version !== 'number' || d.version > VERSION) bad('creato da una versione più recente dell\'app');
  for (const k of ['folders', 'notebooks', 'pages', 'strokes'] as const) if (!Array.isArray(d[k])) bad(`manca "${k}"`);
  const str = (v: unknown) => typeof v === 'string';
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const folders = new Set(d.folders.map((f) => (str(f.id) && str(f.name) ? f.id : bad('cartella senza nome'))));
  const notebooks = new Set(d.notebooks.map((n) =>
    str(n.id) && str(n.title) && (n.folderId === '' || folders.has(n.folderId)) ? n.id : bad(`quaderno "${n.title}" incompleto`)));
  const pages = new Set(d.pages.map((p) =>
    str(p.id) && notebooks.has(p.notebookId) && num(p.w) && num(p.h) && (!p.pdf || pdfIds.has(p.pdf.fileId)) ? p.id : bad('pagina incompleta o PDF mancante')));
  for (const s of d.strokes) {
    if (!num(s.id) || !pages.has(s.pageId) || !Array.isArray(s.points) || !num(s.size) || !str(s.color) || (s.tool !== 'pen' && s.tool !== 'highlighter')) bad('tratto incompleto');
  }
}
