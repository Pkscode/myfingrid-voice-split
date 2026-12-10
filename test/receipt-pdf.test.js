import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pdfPageImage, pageScale, isPdf, MAX_PDF_BYTES } from '../public/receipt-pdf.js';

// A stand-in for pdf.js: records the options it was given and draws nothing. Real rendering is checked in a browser.
function fakePdfJs({ pages = 1, width = 595, height = 842, fail = null, renderFail = false } = {}) {
  const calls = { options: null, render: null, destroyed: 0 };
  const pdfjs = {
    AnnotationMode: { DISABLE: 0 },
    getDocument(options) {
      calls.options = options;
      const page = {
        getViewport: ({ scale }) => ({ width: width * scale, height: height * scale, scale }),
        render(args) { calls.render = args; return { promise: renderFail ? Promise.reject(new Error('bad page')) : Promise.resolve() }; },
      };
      return { promise: fail ? Promise.reject(Object.assign(new Error('x'), { name: fail })) : Promise.resolve({ numPages: pages, getPage: async n => { assert.equal(n, 1); return page; } }), destroy: async () => { calls.destroyed++; } };
    },
  };
  return { pdfjs, calls };
}
function fakeDoc(dataUrlLength = 1000) {
  const canvas = { width: 0, height: 0, qualities: [], getContext: () => ({ fillRect() {} }), toDataURL(type, quality) { assert.equal(type, 'image/jpeg'); canvas.qualities.push(quality); return 'data:image/jpeg;base64,' + 'A'.repeat(dataUrlLength); } };
  return { doc: { createElement: tag => { assert.equal(tag, 'canvas'); return canvas; } }, canvas };
}
const pdfFile = (size = 2000, extra = {}) => ({ type: 'application/pdf', name: 'bill.pdf', size, arrayBuffer: async () => new ArrayBuffer(8), ...extra });

test('page 1 is drawn with eval, WebAssembly, forms and annotations off, and sent as a JPEG', async () => {
  const { pdfjs, calls } = fakePdfJs({ pages: 3 });
  const { doc, canvas } = fakeDoc();
  const result = await pdfPageImage(pdfFile(), { doc, load: async () => pdfjs });
  assert.match(result.image, /^data:image\/jpeg;base64,/);
  assert.equal(result.pages, 3);
  assert.equal(calls.options.isEvalSupported, false);
  assert.equal(calls.options.useWasm, false);
  assert.equal(calls.options.enableXfa, false);
  assert.ok(calls.options.data instanceof Uint8Array);
  assert.equal(calls.render.annotationMode, 0);
  assert.equal(calls.render.canvas, canvas);
  assert.deepEqual([canvas.width, canvas.height], [1400, 1981], 'an A4 page is drawn 1400 px wide');
  assert.equal(calls.destroyed, 1, 'the document is closed afterwards');
});

test('narrow till rolls are enlarged up to 3×, long ones are capped in height', () => {
  assert.equal(pageScale(226, 800), 3);
  assert.equal(pageScale(226, 2000), 1.6);
  assert.equal(pageScale(595, 842), 1400 / 595);
  assert.equal(pageScale(2000, 1000), 0.7);
});

test('wrong type, too large, password, broken and unloadable PDFs give plain messages and close the document', async () => {
  const { doc } = fakeDoc();
  await assert.rejects(pdfPageImage({ type: 'image/jpeg', size: 10 }, { doc }), /Choose a PDF/);
  await assert.rejects(pdfPageImage(pdfFile(MAX_PDF_BYTES + 1), { doc }), /under 15 MB/);
  await assert.rejects(pdfPageImage(pdfFile(), { doc, load: async () => { throw new Error('network'); } }), /couldn’t load/);
  for (const [fail, message] of [['PasswordException', /password-protected/], ['InvalidPDFException', /couldn’t be opened/]]) {
    const { pdfjs, calls } = fakePdfJs({ fail });
    await assert.rejects(pdfPageImage(pdfFile(), { doc, load: async () => pdfjs }), message);
    assert.equal(calls.destroyed, 1);
  }
  const broken = fakePdfJs({ renderFail: true });
  await assert.rejects(pdfPageImage(pdfFile(), { doc, load: async () => broken.pdfjs }), /couldn’t be drawn/);
  assert.equal(broken.calls.destroyed, 1);
  const huge = fakePdfJs();
  await assert.rejects(pdfPageImage(pdfFile(), { doc: fakeDoc(4_000_000).doc, load: async () => huge.pdfjs }), /page is too detailed/);
});

test('closing the review stops a PDF that is still opening', async () => {
  const { pdfjs, calls } = fakePdfJs();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(pdfPageImage(pdfFile(), { doc: fakeDoc().doc, load: async () => pdfjs, signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls.options, null, 'nothing was opened');
});

test('PDF detection, the review wiring and the vendored files', async () => {
  assert.equal(isPdf({ type: 'application/pdf' }), true);
  assert.equal(isPdf({ type: '', name: 'Bill.PDF' }), true);
  assert.equal(isPdf({ type: 'image/png', name: 'x.pdf' }), false);
  assert.equal(isPdf(null), false);
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="receiptPhoto" type="file" accept="image\/\*,application\/pdf,\.pdf"/);
  assert.match(html, /only page 1 is turned into a picture on this device and sent; the PDF itself isn’t/);
  const build = await readFile(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
  assert.match(build, /legacy\/build\/pdf\.min\.mjs','pdf\.js'/);
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(pkg.dependencies['pdfjs-dist'], /^\d+\.\d+\.\d+$/, 'pinned to an exact version');
});
