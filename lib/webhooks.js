import { verifyWebhook, parseEvent } from '../public/khata/mock-rail.js';
import { matchEvent } from '../public/khata/reconcile.js';
import { commitKhata, validateKhataState } from '../public/khata/khata-domain.js';
import { upgradeKhata } from '../public/khata/khata-store.js';
import { serviceDatabase } from './supabase-server.js';
import { readText, failure, diagnostics, defaultLogger } from './http.js';

// Signed webhook intake (plan section 6.6): verify the HMAC on the raw body, find the one khata holding the payment's
// reference, match with the same reconcile.js the browser uses, and save with the version check (3 tries).
// shortcut: an event without a payment reference is not routed to any merchant (a real provider sends each merchant's
// events to its own account); it changes nothing. Per-merchant webhook accounts come with a real provider.
const ATTEMPTS = 3;

export async function receiveEvent(db, rawBody, headers, { secret, now = () => new Date() }) {
  const at = now();
  if (!await verifyWebhook(rawBody, headers, secret, Math.floor(at.getTime() / 1000))) throw failure('Payment event signature is not valid.', 401);
  let event;
  try { event = parseEvent(rawBody); } catch { throw failure('Invalid payment event.', 400); }
  if (!event.referenceId) return { status: 'unrouted' };
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const row = await db.find({ reference: event.referenceId });
    if (!row) return { status: 'unrouted' };
    let state;
    try { state = validateKhataState(upgradeKhata(row.khata, at)); } catch { throw failure('The khata for this payment could not be opened.', 500); }
    const match = matchEvent(state, event, { now: at });
    if (match.status === 'repeat') return { status: 'duplicate' };
    const next = commitKhata(state, match.save);
    if (next === state) return { status: match.status };
    try { await db.save(row.merchant_id, row.version, next); return { status: match.status }; }
    catch (error) { if (error.code !== '40001') throw error; }
  }
  throw failure('The khata kept changing. The provider will retry.', 503);
}

export async function handleWebhook(request, { env = process.env, fetcher = fetch, now = () => new Date(), logger = defaultLogger } = {}) {
  const { state, reply } = diagnostics('khata_webhook', logger);
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } });
  try {
    const db = serviceDatabase(env, fetcher), secret = env.MOCK_WEBHOOK_SECRET;
    if (!db || !secret) return reply({ error: 'Payment webhooks are not configured.' }, 503);
    const rawBody = await readText(request);
    state.stage = 'reconcile';
    const result = await receiveEvent(db, rawBody, request.headers, { secret, now });
    state.stage = 'complete';
    return reply({ status: result.status });
  } catch (error) {
    return reply({ error: error.status ? error.message : 'Payment event could not be processed. The provider will retry.' }, error.status || 500);
  }
}
