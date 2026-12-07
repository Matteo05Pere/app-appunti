import { COVERS, ROOT, createNotebook, deleteFolder, deleteNotebook, newId, type Background, type Notebook, type NotesDB } from './store';
import { BACKGROUNDS } from './paper';
import { askChoice, askConfirm, askForm, askText, h, iconButton, icons, radios } from './ui';

export interface LibraryHost {
  open(notebookId: string): void;
  openFolder(folderId: string): void;
  importPdf(file: File, folderId: string): void;
  backup(): void;
  restore(file: File): void;
}


const dateFmt = new Intl.DateTimeFormat('it', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Schermata iniziale: cartelle e quaderni. `folderId` = ROOT per la cima. */
export async function openLibrary(root: HTMLElement, db: NotesDB, folderId: string, host: LibraryHost) {
  const [folders, notebooks] = await Promise.all([db.folders.toArray(), db.notebooks.toArray()]);
  const folder = folders.find((f) => f.id === folderId);
  if (folderId !== ROOT && !folder) { host.openFolder(ROOT); return undefined; }
  const rerender = () => openLibrary(root, db, folderId, host);

  const pdfInput = h('input', { type: 'file', accept: 'application/pdf,.pdf', hidden: '' });
  pdfInput.addEventListener('change', () => { const f = pdfInput.files?.[0]; if (f) host.importPdf(f, folderId); });
  const zipInput = h('input', { type: 'file', accept: 'application/zip,.zip', hidden: '' });
  zipInput.addEventListener('change', () => { const f = zipInput.files?.[0]; if (f) host.restore(f); });

  const newNotebook = h('button', { type: 'button', class: 'primary' }, '+ Quaderno');
  newNotebook.addEventListener('click', async () => {
    const fields = await notebookForm('Nuovo quaderno', 'Crea', { title: `Quaderno ${notebooks.length + 1}`, color: COVERS[notebooks.length % COVERS.length], background: 'grid' });
    if (fields) host.open(await createNotebook(db, { ...fields, folderId }));
  });
  const importBtn = h('button', { type: 'button' }, 'Importa PDF');
  importBtn.addEventListener('click', () => pdfInput.click());
  const newFolder = h('button', { type: 'button' }, '+ Cartella');
  newFolder.addEventListener('click', async () => {
    const name = await askText('Nuova cartella', '', 'Crea');
    if (name) { await db.folders.add({ id: newId(), name }); rerender(); }
  });
  const moreBtn = iconButton(icons.more, 'Backup');
  moreBtn.addEventListener('click', async () => {
    const choice = await askChoice('Backup', [
      { value: 'save', label: 'Salva un backup di tutti i quaderni' },
      { value: 'restore', label: 'Ripristina da un backup…' },
    ]);
    if (choice === 'save') host.backup();
    if (choice === 'restore') zipInput.click();
  });

  const back = iconButton(icons.back, 'Tutti i quaderni');
  back.addEventListener('click', () => host.openFolder(ROOT));
  const header = h('header', { class: 'lib-header' },
    ...(folder ? [back] : []),
    h('h1', {}, folder ? folder.name : 'Appunti'),
    h('div', { class: 'lib-actions' }, newNotebook, importBtn, ...(folder ? [] : [newFolder]), moreBtn),
    pdfInput, zipInput);

  const cards: HTMLElement[] = [];
  if (!folder) {
    for (const f of [...folders].sort((a, b) => a.name.localeCompare(b.name, 'it'))) {
      const count = notebooks.filter((n) => n.folderId === f.id).length;
      const open = h('button', { type: 'button', class: 'card-open' },
        h('div', { class: 'cover folder' }), h('div', { class: 'name' }, f.name), h('div', { class: 'meta' }, `${count} quaderni`));
      open.querySelector('.cover')!.innerHTML = icons.folder;
      open.addEventListener('click', () => host.openFolder(f.id));
      const menu = iconButton(icons.more, `Opzioni di ${f.name}`, { class: 'icon card-menu' });
      menu.addEventListener('click', async () => {
        const choice = await askChoice(f.name, [{ value: 'rename', label: 'Rinomina' }, { value: 'delete', label: 'Elimina cartella' }]);
        if (choice === 'rename') {
          const name = await askText('Rinomina cartella', f.name);
          if (name) await db.folders.update(f.id, { name });
        }
        if (choice === 'delete' && await askConfirm(`Eliminare la cartella "${f.name}"?`,
          'I quaderni che contiene non vengono eliminati: tornano nella schermata principale.', 'Elimina cartella')) {
          await deleteFolder(db, f.id);
        }
        rerender();
      });
      cards.push(h('div', { class: 'card' }, open, menu));
    }
  }

  const here = notebooks.filter((n) => n.folderId === folderId).sort((a, b) => b.updatedAt - a.updatedAt);
  for (const n of here) {
    const cover = h('div', { class: 'cover' }, h('span', {}, n.title));
    cover.style.setProperty('--c', n.color);
    const open = h('button', { type: 'button', class: 'card-open' }, cover, h('div', { class: 'name' }, n.title),
      h('div', { class: 'meta' }, dateFmt.format(n.updatedAt)));
    open.addEventListener('click', () => host.open(n.id));
    const menu = iconButton(icons.more, `Opzioni di ${n.title}`, { class: 'icon card-menu' });
    menu.addEventListener('click', () => notebookMenu(db, n, folders).then(rerender));
    cards.push(h('div', { class: 'card' }, open, menu));
  }

  const empty = h('p', { class: 'empty' }, folder
    ? 'Questa cartella è vuota. Crea un quaderno o importa un PDF.'
    : 'Nessun quaderno. Crea il primo con "+ Quaderno", oppure importa le slide con "Importa PDF".');
  root.replaceChildren(h('div', { class: 'library' }, header, cards.length ? h('div', { class: 'grid' }, ...cards) : empty));
  return () => root.replaceChildren();
}

async function notebookMenu(db: NotesDB, n: Notebook, folders: { id: string; name: string }[]) {
  const choice = await askChoice(n.title, [
    { value: 'edit', label: 'Nome, copertina e sfondo' },
    ...(folders.length || n.folderId !== ROOT ? [{ value: 'move', label: 'Sposta in una cartella' }] : []),
    { value: 'delete', label: 'Elimina quaderno' },
  ]);
  if (choice === 'edit') {
    const fields = await notebookForm('Modifica quaderno', 'Salva', n);
    if (fields) await db.notebooks.update(n.id, fields);
  } else if (choice === 'move') {
    const to = await askChoice('Sposta in…', [
      // 'root' e non ROOT (''): il valore vuoto vuol dire "annullato".
      ...(n.folderId !== ROOT ? [{ value: 'root', label: 'Fuori dalle cartelle' }] : []),
      ...folders.filter((f) => f.id !== n.folderId).map((f) => ({ value: f.id, label: f.name })),
    ]);
    if (to) await db.notebooks.update(n.id, { folderId: to === 'root' ? ROOT : to });
  } else if (choice === 'delete') {
    if (await askConfirm(`Eliminare "${n.title}"?`, 'Il quaderno e tutte le sue pagine verranno eliminati per sempre. Non si può annullare.', 'Elimina')) {
      await deleteNotebook(db, n.id);
    }
  }
}

async function notebookForm(title: string, ok: string, init: Pick<Notebook, 'title' | 'color' | 'background' | 'dark'>) {
  const name = h('input', { type: 'text', name: 'title', required: '', maxlength: '120', value: init.title, 'aria-label': 'Nome' });
  const dark = h('input', { type: 'checkbox', name: 'dark', role: 'switch' });
  dark.checked = !!init.dark;
  const data = await askForm(title, ok,
    h('label', { class: 'field' }, 'Nome', name),
    h('div', { class: 'field' }, 'Copertina', radios('color', COVERS.map((c, i) => ({ value: c, label: `Colore ${i + 1}`, color: c })), init.color)),
    h('div', { class: 'field' }, 'Sfondo delle pagine', radios('background', BACKGROUNDS, init.background)),
    h('label', { class: 'field toggle' }, dark, 'Carta scura'));
  if (!data) return null;
  return {
    title: String(data.get('title')).trim() || init.title,
    color: String(data.get('color') ?? init.color),
    background: (data.get('background') ?? init.background) as Background,
    dark: data.has('dark'),
  };
}
