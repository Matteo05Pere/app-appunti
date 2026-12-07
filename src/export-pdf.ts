import { PDFDocument, rgb } from 'pdf-lib';
import type { Doc } from './doc';
import type { PageRec } from './store';
import { HIGHLIGHTER_ALPHA, paintOrder, strokeOutline, svgPath } from './ink';
import { PAPER_DOT, PAPER_LINE, paper } from './paper';

const color = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

/** Il quaderno in PDF vettoriale: sfondo (o la pagina del PDF originale) e sopra i tratti. */
export async function exportPdf(doc: Doc, pagePng?: (page: PageRec) => Promise<Uint8Array>): Promise<Blob> {
  const out = await PDFDocument.create();
  out.setTitle(doc.notebook.title);
  out.setCreator('Appunti');
  const sources = new Map<string, Promise<PDFDocument>>();

  for (const page of doc.pages) {
    // Origine dei tratti in coordinate PDF: angolo in alto a sinistra della zona visibile della pagina.
    let origin = { x: 0, y: page.h };
    let p;
    if (page.pdf) {
      const { fileId } = page.pdf;
      if (!sources.has(fileId)) {
        sources.set(fileId, doc.db.pdfs.get(fileId).then((f) => {
          if (!f) throw new Error('PDF originale non trovato');
          return PDFDocument.load(f.data, { ignoreEncryption: true });
        }));
      }
      const src = (await sources.get(fileId))!;
      if (src.isEncrypted && pagePng) {
        // PDF protetto: pdf-lib ne copierebbe i dati cifrati (pagina rovinata). Si mette l'immagine della pagina.
        p = out.addPage([page.w, page.h]);
        p.drawImage(await out.embedPng(await pagePng(page)), { x: 0, y: 0, width: page.w, height: page.h });
      } else {
        // Si copia la pagina originale intera: testo selezionabile e link restano.
        // pdf-lib racchiude il contenuto originale tra q/Q, quindi le sue trasformazioni non toccano i tratti.
        [p] = await out.copyPages(src, [page.pdf.page - 1]);
        out.addPage(p);
        // shortcut: le pagine PDF ruotate (/Rotate) hanno i tratti nel verso sbagliato; le slide normali non lo sono.
        const crop = p.getCropBox();
        origin = { x: crop.x, y: crop.y + crop.height };
      }
    } else {
      p = out.addPage([page.w, page.h]);
      const { lines, dots } = paper(doc.notebook.background, page.w, page.h);
      for (const [x1, y1, x2, y2] of lines) {
        p.drawLine({ start: { x: x1, y: page.h - y1 }, end: { x: x2, y: page.h - y2 }, thickness: 0.4, color: color(PAPER_LINE) });
      }
      for (const [x, y] of dots) p.drawRectangle({ x: x - 0.5, y: page.h - y - 0.5, width: 1, height: 1, color: color(PAPER_DOT) });
    }
    for (const s of paintOrder(doc.strokes.get(page.id) ?? [])) {
      // drawSvgPath usa le coordinate SVG (y verso il basso) a partire da `origin`.
      p.drawSvgPath(svgPath(strokeOutline(s)), {
        ...origin, color: color(s.color), opacity: s.tool === 'highlighter' ? HIGHLIGHTER_ALPHA : 1, borderWidth: 0,
      });
    }
  }
  return new Blob([(await out.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}
