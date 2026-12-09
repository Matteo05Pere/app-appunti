import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { openEditor } from './editor';
import { openLibrary } from './library';
import { importPdf, pagePng, pdfImage, releasePdfs } from './pdf';
import { NotesDB, ROOT } from './store';
import { askConfirm, busy, offerFile } from './ui';

const root = document.querySelector<HTMLElement>('#app')!;
const errorBox = document.querySelector<HTMLElement>('#error')!;
const db = new NotesDB();

function showError(what: string, e: unknown) {
  console.error(e);
  errorBox.hidden = false;
  errorBox.textContent = `${what}: ${e instanceof Error ? e.message : e}`;
}
errorBox.addEventListener('click', () => { errorBox.hidden = true; });

const go = (hash: string) => { location.hash = hash; };
const folderHash = (id: string) => (id === ROOT ? '#/' : `#/f/${encodeURIComponent(id)}`);

/** Esegue un'operazione lunga con l'avviso a schermo; gli errori finiscono nella barra rossa. */
async function task(text: string, what: string, fn: () => Promise<void>) {
  const done = busy(text);
  try { await fn(); } catch (e) { showError(what, e); } finally { done(); }
}

let close: (() => void) | undefined;
let routeId = 0;
async function route() {
  const id = ++routeId;
  close?.();
  close = undefined;
  const [, kind, raw] = /^#\/(n|f)\/(.+)$/.exec(location.hash) ?? [];
  const target = raw ? decodeURIComponent(raw) : ROOT;
  try {
    const opened = kind === 'n'
      ? await openEditor(root, db, target, {
        back: (folderId) => go(folderHash(folderId)),
        error: showError,
        pdfImage,
        exportPdf: (doc) => task('Preparo il PDF…', 'Esportazione non riuscita', async () => {
          await doc.saved;
          const { exportPdf } = await import('./export-pdf');
          const blob = await exportPdf(doc, (page) => pagePng(db, page));
          await offerFile(blob, `${doc.notebook.title.replace(/[\\/:*?"<>|]/g, '-')}.pdf`, 'PDF pronto');
        }),
      })
      : await openLibrary(root, db, target, {
        open: (notebookId) => go(`#/n/${encodeURIComponent(notebookId)}`),
        openFolder: (folderId) => go(folderHash(folderId)),
        importPdf: (file, folderId) => task('Importo il PDF…', 'Importazione non riuscita', async () => {
          go(`#/n/${encodeURIComponent(await importPdf(db, file, folderId))}`);
        }),
        backup: () => task('Preparo il backup…', 'Backup non riuscito', async () => {
          const { makeBackup } = await import('./backup');
          await offerFile(await makeBackup(db), `appunti-backup-${new Date().toISOString().slice(0, 10)}.zip`, 'Backup pronto');
        }),
        restore: async (file) => {
          const ok = await askConfirm('Ripristinare il backup?',
            'Tutti i quaderni di adesso verranno sostituiti da quelli del backup. Non si può annullare.', 'Ripristina');
          if (!ok) return;
          await task('Ripristino il backup…', 'Ripristino non riuscito', async () => {
            const { restoreBackup } = await import('./backup');
            await restoreBackup(db, file);
          });
          await route();
        },
      });
    if (id !== routeId) return opened?.(); // nel frattempo è stata aperta un'altra schermata
    if (kind === 'n' && !opened) return go('#/'); // quaderno inesistente (eliminato, link vecchio)
    close = opened && kind === 'n' ? () => { opened(); releasePdfs(); } : opened ?? undefined;
  } catch (e) {
    showError('Impossibile aprire gli appunti salvati', e);
  }
}

addEventListener('hashchange', route);
navigator.storage?.persist?.();
void route();

// Versione nuova: si cerca a ogni apertura e si applica nella libreria, dove non si sta scrivendo.
// Senza, l'app sulla Home resta su quella vecchia finché iPadOS non la chiude del tutto due volte.
let updateReady = false;
const applyUpdate = () => {
  if (updateReady && !location.hash.startsWith('#/n/') && !document.querySelector('dialog[open]')) void updateSW(true);
};
const updateSW = registerSW({
  onNeedRefresh() { updateReady = true; applyUpdate(); },
  onRegisteredSW(_url, reg) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { void reg?.update(); applyUpdate(); }
    });
  },
});
addEventListener('hashchange', applyUpdate);
