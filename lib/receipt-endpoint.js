import { crossOrigin, defaultLogger, diagnostics, failure, readText } from './http.js';
import { reserve } from './interpret-endpoint.js';
import { checkImage, readReceipt, MAX_IMAGE_BYTES } from './receipt-reader.js';

// /api/receipt (receipt plan S2): reads one bill photo into lines for the itemized review. Same guest token and AI
// allowance as /api/interpret, one scan = one use. The photo is passed to Groq and dropped; nothing is stored, and logs
// keep only request id, status, stage and time (no image, lines, names or amounts).
const BODY_LIMIT = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 1000;
export const receiptEnabled = env => Boolean(env.GROQ_API_KEY && (!env.VERCEL || env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY));

export async function handleReceipt(request, { env = process.env, fetcher = fetch, logger = defaultLogger } = {}) {
  const { state, reply } = diagnostics('receipt_scan', logger);
  if (request.method === 'GET') return reply({ enabled: receiptEnabled(env) });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, POST', 'Cache-Control': 'no-store' } });
  if (!receiptEnabled(env)) return reply({ error: 'Bill scanning is not set up here. Type the lines instead.' }, 503);
  if (crossOrigin(request)) return reply({ error: 'Same-origin requests only.' }, 403);
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) return reply({ error: 'Send the photo as JSON.' }, 415);
  try {
    let body;
    try { body = JSON.parse(await readText(request, BODY_LIMIT)); } catch (error) { throw error.status ? error : failure('Send the photo as JSON.', 400); }
    const keys = body && typeof body === 'object' ? Object.keys(body).sort().join() : '';
    if (keys !== 'image,today' || !/^20\d\d-\d\d-\d\d$/.test(body.today)) throw failure('Send one photo and today’s date.', 400);
    const image = checkImage(body.image);
    state.stage = 'guest_quota';
    await reserve(request, env, fetcher, stage => { state.stage = stage; });
    state.stage = 'groq';
    const receipt = await readReceipt({ image, today: body.today }, { apiKey: env.GROQ_API_KEY, fetcher });
    state.stage = 'complete';
    return reply({ receipt });
  } catch (error) {
    if (error.provider) state.provider = error.provider;
    if (['TimeoutError', 'AbortError'].includes(error.name)) return reply({ error: 'Reading the bill took too long. Try again, or type the lines.' }, 504);
    return reply({ error: error.status ? error.message : 'The bill could not be read. Try a sharper photo, or type the lines.' }, error.status || 422);
  }
}
