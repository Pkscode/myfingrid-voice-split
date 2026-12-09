import { crossOrigin, defaultLogger, diagnostics, failure, readText } from './http.js';
import { verifySession } from './clerk-auth.js';
import { serviceDatabase } from './supabase-server.js';
import { upiKey, sealUpi, openUpi, maskUpi } from './upi-crypto.js';
import { normalizeUpi, upiProblem } from '../public/upi-rules.js';

// /api/upi (owner request, 9 December 2026): the signed-in person's own optional UPI ID, and nobody else's.
// Every read, change and removal is tied to the verified Clerk user id, so ownership is checked on each call.
//   GET     → {upi: null | {masked} | {unreadable: true}}   masked by default
//   POST    {upiId}            → saves it (trimmed, checked, encrypted)        → {upi: {masked}}
//   POST    {action: 'reveal'} → the owner's explicit Show                      → {upi: {masked, upiId}}
//   DELETE  → removes it                                                       → {upi: null}
// It never starts a payment or marks anything as settled, and it is not part of the ledger, voice transcripts or AI
// requests. Logs keep only request id, status, stage and time.
function bodyFrom(text) {
  let body;
  try { body = JSON.parse(text); } catch { throw failure('Send the UPI ID as JSON.', 400); }
  const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : [];
  if (keys.length === 1 && keys[0] === 'action' && body.action === 'reveal') return { reveal: true };
  if (keys.length !== 1 || keys[0] !== 'upiId' || typeof body.upiId !== 'string') throw failure('Send a UPI ID.', 400);
  const upiId = normalizeUpi(body.upiId), problem = upiProblem(upiId);
  if (problem) throw Object.assign(failure(problem, 400), { field: 'upiId' });
  return { upiId };
}
function current(row, key) {
  if (!row.upi_ciphertext) return null;
  try { return openUpi({ ciphertext: row.upi_ciphertext, iv: row.upi_iv, keyVersion: row.upi_key_version }, row.id, key); }
  catch { return undefined; }
}
export async function handleUpi(request, { env = process.env, fetcher = fetch, logger = defaultLogger, now = Date.now(), keys, database } = {}) {
  const { state, reply } = diagnostics('upi', logger);
  if (!['GET', 'POST', 'DELETE'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, POST, DELETE', 'Cache-Control': 'no-store' } });
  if (crossOrigin(request)) return reply({ error: 'Same-origin requests only.' }, 403);
  try {
    state.stage = 'auth';
    const session = await verifySession(request, { env, fetcher, now, ...(keys ? { keys } : {}) });
    const key = upiKey(env), db = database === undefined ? serviceDatabase(env, fetcher) : database;
    if (!key || !db) throw failure('UPI IDs are not configured.', 503);
    if (request.method === 'DELETE') {
      state.stage = 'remove';
      await db.clearUpi(session.userId);
      return reply({ upi: null });
    }
    let action = null;
    if (request.method === 'POST') {
      state.stage = 'input';
      if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw failure('Send the UPI ID as JSON.', 415);
      action = bodyFrom(await readText(request, 2000));
    }
    state.stage = 'read';
    const row = await db.upiFor(session.userId);
    if (action?.upiId) {
      state.stage = 'save';
      await db.setUpi(session.userId, row.id, sealUpi(action.upiId, row.id, key));
      return reply({ upi: { masked: maskUpi(action.upiId) } });
    }
    const plain = current(row, key);
    if (plain === null) return reply({ upi: null });
    if (plain === undefined) return reply({ upi: { unreadable: true } });
    return reply({ upi: { masked: maskUpi(plain), ...(action?.reveal ? { upiId: plain } : {}) } });
  } catch (error) {
    if (error.status === 502 && 'code' in error) return reply({ error: 'UPI IDs are unavailable right now. Try again.' }, 502);
    if (error.status) return reply({ error: error.message, ...(error.field ? { field: error.field } : {}) }, error.status);
    return reply({ error: 'Your UPI ID could not be saved. Try again.' }, 500);
  }
}
