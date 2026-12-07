# Progetto
App personale per appunti a mano su iPad con Apple Pencil.
PWA offline-first: niente account, niente pubblicità, dati solo sul dispositivo.
Specifica e fasi: SPEC.md

# Comandi
- npm run dev -- --host   (aprire dall'iPad sulla stessa rete Wi-Fi)
- npm test                (Vitest)
- npm run build

# Regole
- TypeScript strict. Il disegno è Canvas 2D puro, fuori dal framework UI.
- Disegna solo pointerType "pen"; il dito sposta e zooma.
- Ogni cambio al formato dati: nuova versione dello schema Dexie + migrazione + test.

# Attenzione
- Su iPad: touch-action: none sul canvas e preventDefault sui touch,
  altrimenti Safari scorre la pagina e Scribble ruba i tratti.
- Leggere i punti con getCoalescedEvents() per non perdere campioni della Pencil.
