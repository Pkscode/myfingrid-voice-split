// PDF bills (receipt plan S4, 10 December 2026). Page 1 is drawn in this browser with Mozilla's pdf.js (Apache-2.0,
// pinned in package.json, served as /vendor/pdf.js), then sent like a photo: only that JPEG goes to /api/receipt, never
// the PDF. pdf.js runs with eval, WebAssembly, forms (XFA) and annotations off; nothing in the PDF is run or followed.
// shortcut: page 1 only; a bill that runs onto more pages gets the rest typed in. Read more pages if people ask.
import { encodeCanvas } from './receipt-scan.js';

export const MAX_PDF_BYTES = 15_000_000;
export const isPdf = file => Boolean(file) && (file.type === 'application/pdf' || (!file.type && /\.pdf$/iu.test(file.name ?? '')));

let library = null;
export function loadPdfJs() {
  library ??= import('./vendor/pdf.js').then(pdfjs => {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.js', import.meta.url).href;
    return pdfjs;
  }).catch(error => { library = null; throw error; });
  return library;
}

// Wide pages (A4 invoices) are drawn about 1400 px wide; narrow till rolls up to 3× so small print stays readable,
// and at most 3200 px tall.
export function pageScale(width, height, { maxWidth = 1400, maxHeight = 3200, maxScale = 3 } = {}) {
  return Math.min(maxScale, maxWidth / width, maxHeight / height);
}

const aborted = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });

export async function pdfPageImage(file, { doc = globalThis.document, load = loadPdfJs, signal = null } = {}) {
  if (!isPdf(file)) throw new Error('Choose a PDF bill.');
  if (file.size > MAX_PDF_BYTES) throw new Error('That PDF is too large. Choose one under 15 MB, or take a photo of the bill.');
  let pdfjs;
  try { pdfjs = await load(); } catch { throw new Error('The PDF reader couldn’t load. Take a photo or screenshot of the bill instead.'); }
  if (signal?.aborted) throw aborted();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, useWasm: false, enableXfa: false, maxImageSize: 4096 * 4096, stopAtErrors: false });
  const stop = () => { void task.destroy(); };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    let pdf;
    try { pdf = await task.promise; }
    catch (error) {
      if (signal?.aborted) throw aborted();
      throw new Error(error?.name === 'PasswordException' ? 'That PDF is password-protected. Open it, take a screenshot of the bill and scan that instead.' : 'That PDF couldn’t be opened. Try a photo or screenshot of the bill.');
    }
    try {
      const page = await pdf.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: pageScale(base.width, base.height) });
      const canvas = doc.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width)); canvas.height = Math.max(1, Math.floor(viewport.height));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, canvas, viewport, annotationMode: pdfjs.AnnotationMode?.DISABLE ?? 0 }).promise;
      if (signal?.aborted) throw aborted();
      return { image: encodeCanvas(canvas, 'That PDF page is too detailed to send. Take a photo or screenshot of the bill instead.'), pages: pdf.numPages };
    } catch (error) {
      if (signal?.aborted) throw aborted();
      if (/too detailed/u.test(error?.message ?? '')) throw error;
      throw new Error('That PDF couldn’t be drawn. Try a photo or screenshot of the bill.');
    }
  } finally {
    signal?.removeEventListener('abort', stop);
    await task.destroy();
  }
}
