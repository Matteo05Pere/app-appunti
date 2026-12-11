import { alphaOf, inkColor, outline, svgPath } from './ink';
import { SIZE_RANGE, newId, type NotesDB, type Point, type Preset, type Tool } from './store';
import { h, iconButton, icons, onLongPress, openPopover, prefs } from './ui';

export type ToolName = Tool | 'eraser' | 'lasso';

const TOOLS: { tool: ToolName; label: string }[] = [
  { tool: 'pen', label: 'Penna' }, { tool: 'highlighter', label: 'Evidenziatore' },
  { tool: 'eraser', label: 'Gomma' }, { tool: 'lasso', label: 'Lazo' },
];

/**
 * Colori nel pannello: tre di partenza per strumento, gli altri si aggiungono col "+" (selettore dell'iPad)
 * e si tolgono tenendoli premuti. Valgono per tutti i quaderni e anche per i colori sopra la selezione.
 */
const DEFAULT_COLORS: Record<Tool, string[]> = {
  pen: ['#1c1c1e', '#188038', '#d93025'], // nero, verde, rosso
  highlighter: ['#ffe94d', '#7ee081', '#ff8fc7'], // giallo, verde chiaro, rosa: si leggono bene sopra il nero
};
const MAX_COLORS = 12;
const COLOR_NAMES: Record<string, string> = {
  '#1c1c1e': 'Nero', '#188038': 'Verde', '#d93025': 'Rosso', '#1f4e9c': 'Blu scuro',
  '#ffe94d': 'Giallo', '#7ee081': 'Verde chiaro', '#ff8fc7': 'Rosa',
};
export const colorName = (color: string) => COLOR_NAMES[color] ?? 'Colore personalizzato';

export function colorsOf(tool: Tool): string[] {
  const saved = prefs.get(`colori:${tool}`);
  const ok = Array.isArray(saved) && saved.length > 0 && saved.every((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c));
  return ok ? saved as string[] : [...DEFAULT_COLORS[tool]];
}
const saveColors = (tool: Tool, colors: string[]) => prefs.set(`colori:${tool}`, colors);

const MAX_PRESETS = 8;
const NAMES: Record<Tool, string> = { pen: 'Penna', highlighter: 'Evidenziatore' };
const NEW: Record<Tool, string> = { pen: 'Nuova penna', highlighter: 'Nuovo evidenziatore' };
const THIS: Record<Tool, string> = { pen: 'questa penna', highlighter: 'questo evidenziatore' };

/** Gomma: `stroke` toglie il tratto intero (predefinita), `partial` solo la parte che tocca. */
export type EraserMode = 'stroke' | 'partial';
/** Lazo: `free` a mano libera (predefinito), `rect` un rettangolo tirato da un angolo all'altro. */
export type LassoMode = 'free' | 'rect';

/** Gomma e lazo si ritoccano per scegliere il tipo; il primo è il predefinito, gli altri hanno un puntino sotto l'icona. */
const MODES = {
  eraser: { title: 'Gomma', options: [{ mode: 'stroke', label: 'Tratto intero' }, { mode: 'partial', label: 'Solo dove passa' }], other: 'Gomma parziale' },
  lasso: { title: 'Lazo', options: [{ mode: 'free', label: 'A mano libera' }, { mode: 'rect', label: 'Rettangolo' }], other: 'Selezione a rettangolo' },
} as const;
type ModeTool = keyof typeof MODES;

interface State { tool: ToolName; active: Partial<Record<Tool, string>>; lastInk: Tool; eraser: EraserMode; lasso: LassoMode }

export interface ToolbarHooks {
  back(): void;
  rename(): void;
  undo(): void;
  redo(): void;
  more(anchor: HTMLElement): void;
  /** Strumento o penna cambiati. */
  changed(): void;
  error(what: string, e: unknown): void;
}

/** Tre capsule di vetro sopra la pagina: ‹ titolo | strumenti e penne preferite dello strumento attivo | annulla ripeti ⋯ */
export class Toolbar {
  readonly el: HTMLElement;
  private db: NotesDB;
  private presets: Preset[];
  private hooks: ToolbarHooks;
  private state: State;
  private dark = false;
  private titleText = h('span');
  private title = h('button', { type: 'button', class: 'title', title: 'Rinomina' }, this.titleText);
  private toolBtns: HTMLButtonElement[];
  private row = h('div', { class: 'presets', role: 'toolbar', 'aria-label': 'Penne preferite' });
  private undoBtn = iconButton(icons.undo, 'Annulla');
  private redoBtn = iconButton(icons.redo, 'Ripeti');

  constructor(db: NotesDB, presets: Preset[], hooks: ToolbarHooks) {
    this.db = db;
    this.presets = presets;
    this.hooks = hooks;
    const saved = prefs.get('toolbar') as Partial<State> | undefined;
    this.state = { tool: 'pen', active: {}, lastInk: 'pen', eraser: 'stroke', lasso: 'free', ...saved };
    // 11 dic: le penne di partenza sono nero, verde, rosso. La blu di partenza mai cambiata diventa verde, una volta sola.
    if (!prefs.get('penne:verde')) {
      for (const p of presets) if (p.tool === 'pen' && p.color === '#1f4e9c' && p.size === 3) { p.color = '#188038'; this.store(p); }
      prefs.set('penne:verde', true);
    }

    const back = iconButton(icons.back, 'Torna alla libreria');
    back.addEventListener('click', () => hooks.back());
    this.title.insertAdjacentHTML('beforeend', icons.chevron); // icona fissa di ui.ts
    this.title.addEventListener('click', () => hooks.rename());
    this.toolBtns = TOOLS.map(({ tool, label }) => {
      const b = iconButton(icons[tool], label, { class: 'icon tool' });
      b.addEventListener('click', () => {
        // Toccare di nuovo penna o evidenziatore apre il pannello della penna attiva; gomma e lazo, la scelta del tipo.
        if (tool === this.state.tool && (tool === 'pen' || tool === 'highlighter')) this.openPanel();
        else if (tool === this.state.tool && (tool === 'eraser' || tool === 'lasso')) this.openModes(tool, b);
        else this.setTool(tool);
      });
      return b;
    });
    this.undoBtn.addEventListener('click', () => hooks.undo());
    this.redoBtn.addEventListener('click', () => hooks.redo());
    const more = iconButton(icons.more, 'Altro');
    more.addEventListener('click', () => hooks.more(more));

    // Gli strumenti stanno subito dopo il titolo, non al centro: cambiando strumento la fila delle penne
    // cambia lunghezza, e gli strumenti non devono spostarsi sotto il dito.
    this.el = h('header', { class: 'toolbar' },
      h('div', { class: 'capsule glass side' }, back, this.title),
      h('div', { class: 'capsule glass middle' }, h('div', { class: 'tools' }, ...this.toolBtns), this.row),
      h('div', { class: 'capsule glass end' }, this.undoBtn, this.redoBtn, more));
    this.render();
  }

  get tool(): ToolName { return this.state.tool; }
  get eraser(): EraserMode { return this.state.eraser; }
  get lasso(): LassoMode { return this.state.lasso; }

  /** La penna attiva dello strumento in mano (penna o evidenziatore). */
  get preset(): Preset | undefined {
    const tool = this.state.tool;
    return tool === 'pen' || tool === 'highlighter' ? this.activeOf(tool) : undefined;
  }

  setTool(tool: ToolName) {
    this.state.tool = tool;
    if (tool === 'pen' || tool === 'highlighter') this.state.lastInk = tool;
    this.save();
    this.render();
    this.hooks.changed();
  }

  /** Dopo la gomma: si torna all'ultima penna o all'ultimo evidenziatore usati. */
  returnToInk() { this.setTool(this.state.lastInk); }

  refresh(info: { title: string; canUndo: boolean; canRedo: boolean; dark: boolean }) {
    this.titleText.textContent = info.title;
    this.undoBtn.disabled = !info.canUndo;
    this.redoBtn.disabled = !info.canRedo;
    if (info.dark !== this.dark) {
      this.dark = info.dark;
      this.render();
    }
  }

  private activeOf(tool: Tool): Preset {
    const mine = this.presets.filter((p) => p.tool === tool);
    return mine.find((p) => p.id === this.state.active[tool]) ?? mine[0];
  }

  private save() { prefs.set('toolbar', this.state); }

  private render() {
    this.toolBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(TOOLS[i].tool === this.state.tool)));
    for (const tool of ['eraser', 'lasso'] as const) {
      const b = this.toolBtns[TOOLS.findIndex((t) => t.tool === tool)];
      const other = this.state[tool] !== MODES[tool].options[0].mode;
      b.setAttribute('aria-label', other ? MODES[tool].other : MODES[tool].title);
      b.classList.toggle('other-mode', other);
    }
    const tool = this.state.tool;
    // Con gomma e lazo la fila resta vuota ma tiene il suo posto: gli strumenti non si spostano sotto il dito.
    if (tool !== 'pen' && tool !== 'highlighter') return this.row.replaceChildren();
    const mine = this.presets.filter((p) => p.tool === tool);
    const active = this.activeOf(tool);
    const add = iconButton(icons.plus, NEW[tool], { class: 'icon add' });
    add.addEventListener('click', () => this.addPreset(tool));
    this.row.replaceChildren(...mine.map((p) => this.presetButton(p, p === active)), ...(mine.length < MAX_PRESETS ? [add] : []));
  }

  private presetButton(p: Preset, active: boolean) {
    const name = colorName(p.color).toLowerCase();
    const b = h('button', {
      type: 'button', class: `preset ${p.tool}`, 'aria-pressed': String(active),
      'aria-label': `${NAMES[p.tool]} ${name}, spessore ${p.size}${active ? ' (tocca di nuovo per cambiarla)' : ''}`,
    }, h('span', { class: 'tip' }));
    b.style.setProperty('--c', inkColor(p.color, this.dark));
    b.addEventListener('click', () => {
      if (active) return this.openPanel();
      this.state.active[p.tool] = p.id;
      this.save();
      this.render();
      this.hooks.changed();
    });
    onLongPress(b, () => this.removePreset(p));
    return b;
  }

  private store(p: Preset) {
    this.db.presets.put(p).catch((e) => this.hooks.error('Penna non salvata', e));
  }

  private addPreset(tool: Tool) {
    const from = this.activeOf(tool);
    const p: Preset = { ...from, id: newId(), order: Math.max(...this.presets.map((q) => q.order)) + 1 };
    this.presets.push(p);
    this.store(p);
    this.state.active[tool] = p.id;
    this.save();
    this.render();
    this.hooks.changed();
    this.openPanel();
  }

  private removePreset(p: Preset) {
    if (this.presets.filter((q) => q.tool === p.tool).length <= 1) return; // ne resta sempre almeno una
    this.presets.splice(this.presets.indexOf(p), 1);
    this.db.presets.delete(p.id).catch((e) => this.hooks.error('Penna non eliminata', e));
    this.render();
    this.hooks.changed();
  }

  private openModes(tool: ModeTool, anchor: HTMLElement) {
    const { title, options } = MODES[tool];
    const close = openPopover(anchor,
      h('div', { class: 'label' }, title),
      h('div', { class: 'pills' }, ...options.map(({ mode, label }) => {
        const b = h('button', { type: 'button', class: 'pill', 'aria-pressed': String(mode === this.state[tool]) }, label);
        b.addEventListener('click', () => { Object.assign(this.state, { [tool]: mode }); this.save(); this.render(); close(); });
        return b;
      })));
  }

  /** Pannello della penna attiva: i suoi colori, "+" per aggiungerne (selettore dell'iPad), spessore con anteprima. */
  private openPanel() {
    const p = this.preset;
    if (!p) return;
    const r = SIZE_RANGE[p.tool];
    const preview = h('div', { class: this.dark ? 'preview dark' : 'preview' });
    let colors = colorsOf(p.tool);
    const palette = h('div', { class: 'palette' });
    const picker = h('input', { type: 'color', value: p.color, 'aria-label': 'Aggiungi un colore' });
    picker.addEventListener('input', () => update({ color: picker.value })); // mentre si sceglie, la penna lo prova
    picker.addEventListener('change', () => {
      if (!colors.includes(picker.value)) { colors = [...colors, picker.value]; saveColors(p.tool, colors); }
      fillPalette();
    });
    const fillPalette = () => {
      palette.replaceChildren(...colors.map((color) => {
        const b = h('button', { type: 'button', class: 'swatch-btn', 'aria-label': colorName(color), 'aria-pressed': String(color === p.color) });
        b.style.setProperty('--c', inkColor(color, this.dark));
        b.addEventListener('click', () => update({ color }));
        onLongPress(b, () => { // tenuto premuto: il colore esce dal pannello (ne resta sempre almeno uno)
          if (colors.length <= 1) return;
          colors = colors.filter((c) => c !== color);
          saveColors(p.tool, colors);
          fillPalette();
        });
        return b;
      }), ...(colors.length < MAX_COLORS ? [h('label', { class: 'swatch-btn add-color', title: 'Aggiungi un colore' }, picker)] : []));
      palette.querySelector('.add-color')?.insertAdjacentHTML('beforeend', icons.plus); // icona fissa di ui.ts
    };
    const slider = h('input', { type: 'range', min: String(r.min), max: String(r.max), step: String(r.step), value: String(p.size), 'aria-label': 'Spessore' });
    slider.addEventListener('input', () => update({ size: Number(slider.value) }));

    const update = (fields: Partial<Pick<Preset, 'color' | 'size'>>) => {
      Object.assign(p, fields);
      this.store(p);
      if (fields.color) picker.value = p.color;
      palette.querySelectorAll('button.swatch-btn').forEach((b, i) => b.setAttribute('aria-pressed', String(colors[i] === p.color)));
      // Anteprima: un'onda disegnata con lo stesso motore dei tratti, come esce dalla Pencil senza pressione.
      const pts: Point[] = Array.from({ length: 40 }, (_, i) => [12 + i * 5.5, 22 + Math.sin(i / 4) * 8, 0.5]);
      preview.innerHTML = `<svg viewBox="0 0 240 44" aria-hidden="true"><path d="${svgPath(outline(p.tool, p.size, pts))}" fill="${inkColor(p.color, this.dark)}" fill-opacity="${alphaOf(p.tool)}"/></svg>`;
      this.render();
      this.hooks.changed();
    };
    fillPalette();
    update({});
    // Dopo update: la fila è stata ridisegnata, il pulsante da cui misurare è quello nuovo.
    const anchor = this.row.querySelector<HTMLElement>('[aria-pressed=true]')!;

    const remove = h('button', { type: 'button', class: 'menu-item danger-text' }, `Elimina ${THIS[p.tool]}`);
    remove.disabled = this.presets.filter((q) => q.tool === p.tool).length <= 1;
    const close = openPopover(anchor,
      h('div', { class: 'label' }, NAMES[p.tool]),
      preview,
      palette,
      h('label', { class: 'size' }, h('span', { class: 'label' }, 'Spessore'), slider),
      remove);
    remove.addEventListener('click', () => { close(); this.removePreset(p); });
  }
}
