import { requestStatus } from '../public/khata/reconcile.js';
import { simulateEvent, signEvent } from '../public/khata/mock-rail.js';
import { validateKhataState } from '../public/khata/khata-domain.js';
import { upgradeKhata } from '../public/khata/khata-store.js';
import { serviceDatabase } from './supabase-server.js';
import { receiveEvent } from './webhooks.js';
import { readText, failure, crossOrigin, diagnostics, defaultLogger } from './http.js';

// Demo-only actions behind DEMO_MODE=1 (plan section 9). The pay link's token is the only key: a phone that scanned the
// QR can see what is due (checkout) and pay it (mock-pay). mock-pay builds a SIMULATED event, signs it with the server's
// webhook secret and sends it through the real webhook path, so the merchant's screen settles live. No money moves.
const TOKEN = /^[A-Za-z0-9_-]{32}$/u;
const indiaDay = instant => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
// shortcut: per-instance counters (10 a minute per link, 60 in all); move to durable counters like the AI quota if abused.
const hits = new Map();
function limit(token, at) {
  const minute = Math.floor(at.getTime() / 60000);
  for (const key of hits.keys()) if (!key.startsWith(`${minute}:`)) hits.delete(key);
  const count = key => hits.get(key) ?? 0, one = `${minute}:${token}`, all = `${minute}:*`;
  if (count(one) >= 10 || count(all) >= 60) throw failure('Too many tries. Wait a minute and try again.', 429);
  hits.set(one, count(one) + 1); hits.set(all, count(all) + 1);
}

async function linkFor(db, token, at) {
  const row = await db.find({ token });
  if (!row) throw failure('This pay link was not found. Nothing was paid.', 404);
  let state;
  try { state = validateKhataState(upgradeKhata(row.khata, at)); } catch { throw failure('This pay link could not be opened.', 500); }
  const request = state.paymentRequests.find(r => r.token === token);
  return { state, request, status: requestStatus(state, request, indiaDay(at)) };
}

export async function handleDemo(request, { env = process.env, fetcher = fetch, now = () => new Date(), logger = defaultLogger } = {}) {
  const { state: log, reply } = diagnostics('khata_demo', logger);
  const action = new URL(request.url).searchParams.get('action');
  if (env.DEMO_MODE !== '1' || !['checkout', 'mock-pay'].includes(action)) return reply({ error: 'Not found.' }, 404);
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } });
  if (crossOrigin(request)) return reply({ error: 'Same-origin requests only.' }, 403);
  if (!/^application\/json(?:;|$)/iu.test(request.headers.get('content-type') || '')) return reply({ error: 'Use JSON.' }, 415);
  try {
    const db = serviceDatabase(env, fetcher), secret = env.MOCK_WEBHOOK_SECRET;
    if (!db || !secret) return reply({ error: 'The server demo is not configured.' }, 503);
    let token;
    try { token = JSON.parse(await readText(request, 2000))?.token; } catch (error) { if (error.status) throw error; throw failure('Invalid request.', 400); }
    if (typeof token !== 'string' || !TOKEN.test(token)) return reply({ error: 'This pay link is not valid.' }, 400);
    const at = now();
    limit(token, at);
    log.stage = 'lookup';
    const link = await linkFor(db, token, at);
    const party = link.state.parties.find(p => p.id === link.request.partyId);
    const view = { merchant: link.state.merchant.name, party: party.displayName, referenceId: link.request.referenceId, due: link.status.due, status: link.status.status };
    if (action === 'checkout') { log.stage = 'complete'; return reply(view); }
    if (!['open', 'partially_paid'].includes(link.status.status)) return reply({ error: { paid: 'Already paid in full.', cleared: 'Nothing is due on this link.', expired: 'This link expired.' }[link.status.status], ...view }, 409);
    log.stage = 'pay';
    const event = simulateEvent({ preset: 'full', referenceId: link.request.referenceId, due: link.status.due, now: at });
    const signed = await signEvent(event, secret, Math.floor(at.getTime() / 1000));
    const result = await receiveEvent(db, signed.rawBody, signed.headers, { secret, now: () => at });
    log.stage = 'complete';
    return reply({ status: result.status, paid: event.amountPaise, utrStart: event.utr.slice(0, 7) });
  } catch (error) {
    return reply({ error: error.status ? error.message : 'The demo payment could not be completed. Nothing was paid.' }, error.status || 500);
  }
}
