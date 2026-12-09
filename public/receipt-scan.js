// Bill photos for the itemized review (receipt plan S2). The photo is redrawn at most 1600 px on its longest side and
// re-encoded as JPEG in this browser, which also drops its location and other metadata, then sent once to /api/receipt.
// Nothing keeps the photo: not this page, the server or the saved expense.
const MAX_DATA_URL = Math.ceil(2_500_000 / 3) * 4;

export async function shrinkImage(file, { maxSide = 1600, doc = globalThis.document, createBitmap = globalThis.createImageBitmap } = {}) {
  if (!file || (file.type && !file.type.startsWith('image/'))) throw new Error('Choose a photo of the bill.');
  if (file.size > 25_000_000) throw new Error('That photo is too large. Choose one under 25 MB.');
  let bitmap;
  try { bitmap = await createBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('That photo couldn’t be opened. Try a JPEG or PNG.'); }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = doc.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return encodeCanvas(canvas);
}

// JPEG at quality 0.82, then 0.65, then 0.5, until it fits the server's 2.5 MB limit. Also used for PDF pages.
export function encodeCanvas(canvas, tooLarge = 'That photo is too detailed to send. Crop it to the bill and try again.') {
  for (const quality of [0.82, 0.65, 0.5]) {
    const data = canvas.toDataURL('image/jpeg', quality);
    if (data.length <= MAX_DATA_URL) return data;
  }
  throw new Error(tooLarge);
}

export function createReceiptScanner({ fetcher = fetch, getToken = async () => null } = {}) {
  let configuration;
  return {
    async enabled() {
      try { configuration ??= fetcher('/api/receipt', { cache: 'no-store' }).then(r => r.ok ? r.json() : { enabled: false }); return Boolean((await configuration).enabled); }
      catch { return false; }
    },
    async read(image, today, signal) {
      const token = await getToken();
      const response = await fetcher('/api/receipt', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify({ image, today }), signal });
      let body = {};
      try { body = await response.json(); } catch { /* A non-JSON failure gets the general message below. */ }
      if (!response.ok || !body.receipt) throw Object.assign(new Error(body.error || 'The bill reader is unavailable. Type the lines instead.'), { status: response.status });
      return body.receipt;
    },
  };
}
