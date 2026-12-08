const svg = (body: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;

export const icons = {
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  pen: svg('<path d="M4 20l4-1L19 8l-3-3L5 16z"/><path d="M14 7l3 3"/>'),
  highlighter: svg('<path d="M5 21h6"/><path d="M7 17l-1 3h4l1-3"/><path d="M7 17l9-12 4 3-9 12z"/>'),
  eraser: svg('<path d="M9 20h11"/><path d="M4 15l9-9 6 6-8 8H8z"/><path d="M9 10l6 6"/>'),
  lasso: svg('<ellipse cx="12" cy="10" rx="8" ry="5.5" stroke-dasharray="3 2.5"/><path d="M8 15c-1.5 2.5 0 5 3 5.5"/>'),
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'),
  redo: svg('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>'),
  more: svg('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>'),
  folder: svg('<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  download: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  chevron: svg('<path d="M6 9l6 6 6-6"/>'),
};

/** Crea un elemento; i testi passano sempre da textContent, mai da innerHTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, string>> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v !== undefined) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

export function iconButton(icon: string, label: string, props: Partial<Record<string, string>> = {}) {
  const b = h('button', { type: 'button', 'aria-label': label, title: label, class: 'icon', ...props });
  b.innerHTML = icon; // icone fisse definite qui sopra
  return b;
}

/** Finestra modale; si risolve con il value del pulsante premuto ('' se annullata). */
function modal(title: string, ...content: Node[]): { form: HTMLFormElement; result: Promise<string> } {
  const dlg = h('dialog');
  const form = h('form', { method: 'dialog' }, h('h2', {}, title), ...content);
  dlg.append(form);
  document.body.append(dlg);
  dlg.returnValue = '';
  dlg.showModal();
  const result = new Promise<string>((resolve) =>
    dlg.addEventListener('close', () => { resolve(dlg.returnValue); dlg.remove(); }, { once: true }));
  return { form, result };
}

const actions = (ok: string, danger = false) => {
  // Annulla non è submit: Invio deve confermare, non annullare.
  const cancel = h('button', { type: 'button' }, 'Annulla');
  cancel.addEventListener('click', () => cancel.closest('dialog')?.close(''));
  return h('div', { class: 'actions' }, cancel, h('button', { value: 'ok', class: danger ? 'danger' : 'primary' }, ok));
};

export async function askText(title: string, value: string, ok = 'Salva'): Promise<string | null> {
  const input = h('input', { type: 'text', required: '', maxlength: '120', value, 'aria-label': title });
  const { result } = modal(title, input, actions(ok));
  input.select();
  return (await result) === 'ok' ? input.value.trim() || null : null;
}

export async function askConfirm(title: string, message: string, ok: string, danger = true): Promise<boolean> {
  return (await modal(title, h('p', {}, message), actions(ok, danger)).result) === 'ok';
}

export async function askChoice(title: string, options: { value: string; label: string }[]): Promise<string | null> {
  const list = h('div', { class: 'choices' }, ...options.map((o) => h('button', { value: o.value }, o.label)));
  return (await modal(title, list, h('div', { class: 'actions' }, h('button', { value: '' }, 'Annulla'))).result) || null;
}

/** Gruppo di scelte (radio) per colori o opzioni con etichetta. */
export function radios(name: string, options: { value: string; label: string; color?: string }[], checked: string) {
  return h('div', { class: 'radios', role: 'radiogroup', 'aria-label': name },
    ...options.map((o) => {
      const input = h('input', { type: 'radio', name, value: o.value, 'aria-label': o.label });
      input.checked = o.value === checked;
      const label = h('label', { class: o.color ? 'swatch' : 'pill' }, input, o.color ? '' : o.label);
      if (o.color) label.style.setProperty('--c', o.color);
      return label;
    }));
}

export async function askForm(title: string, ok: string, ...fields: Node[]): Promise<FormData | null> {
  const { form, result } = modal(title, ...fields, actions(ok));
  form.querySelector<HTMLInputElement>('input[type=text]')?.select();
  return (await result) === 'ok' ? new FormData(form) : null;
}

/** Il file è pronto: un tocco per condividerlo o salvarlo (iPad: Condividi → Salva su File). */
export async function offerFile(blob: Blob, name: string, title: string) {
  const file = new File([blob], name, { type: blob.type });
  const share = h('button', { type: 'button', class: 'primary' }, 'Condividi o salva');
  const { form, result } = modal(title, h('p', {}, `${name} (${(blob.size / 1e6).toFixed(1)} MB)`),
    h('div', { class: 'actions' }, h('button', { value: '' }, 'Chiudi'), share));
  // Serve un tocco nuovo: Safari permette la condivisione solo subito dopo un gesto dell'utente.
  share.addEventListener('click', async () => {
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
      else {
        const url = URL.createObjectURL(file);
        h('a', { href: url, download: name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      form.closest('dialog')?.close();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') throw e;
    }
  });
  await result;
}

/** Copre lo schermo durante un'operazione lunga. */
export function busy(text: string): () => void {
  const el = h('div', { class: 'busy', role: 'status' }, h('div', {}, text));
  document.body.append(el);
  return () => el.remove();
}

/** localStorage può mancare o lanciare (navigazione privata): solo comodità, mai dati importanti. */
export const prefs = {
  get(key: string): unknown {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : undefined; } catch { return undefined; }
  },
  set(key: string, value: unknown) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* solo una comodità */ }
  },
};

let closeCurrent: (() => void) | undefined;

/** Pannello sotto `anchor`; si chiude toccando fuori, con Esc, o aprendone un altro. Restituisce la chiusura. */
export function openPopover(anchor: HTMLElement, ...content: Node[]): () => void {
  closeCurrent?.();
  const pop = h('div', { class: 'popover', role: 'dialog' }, ...content);
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${r.bottom + 8}px`;
  pop.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - pop.offsetWidth / 2, innerWidth - pop.offsetWidth - 8))}px`;
  const outside = (e: Event) => { if (!pop.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  // Al prossimo giro: il tocco che ha aperto il pannello non deve anche chiuderlo.
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', esc); });
  function close() {
    pop.remove();
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', esc);
    if (closeCurrent === close) closeCurrent = undefined;
  }
  closeCurrent = close;
  return close;
}
export const closePopover = () => closeCurrent?.();

/** Pressione lunga (mezzo secondo fermi): chiama fn e annulla il click che seguirebbe. */
export function onLongPress(el: HTMLElement, fn: () => void) {
  let timer = 0;
  let fired = false;
  let start = { x: 0, y: 0 };
  el.addEventListener('pointerdown', (e) => {
    fired = false;
    start = { x: e.clientX, y: e.clientY };
    timer = window.setTimeout(() => { fired = true; fn(); }, 500);
  });
  el.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) clearTimeout(timer); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) el.addEventListener(type, () => clearTimeout(timer));
  el.addEventListener('click', (e) => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
