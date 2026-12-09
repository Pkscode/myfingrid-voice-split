import { isVpa, maskVpa } from './upi.js';

// The mock payment rail (plan section 6.2). It plays a payment aggregator: links to the app's own /pay/ page,
// signed webhooks (HMAC-SHA256 over "timestamp.body", ±5 minutes), and simulated UTRs that start with SIM so they can
// never pass for real ones. Real rails are disabled stubs (lib/payments/rail.js); this one never moves money.
export const PROVIDER = 'mock';
// Not a credential: it only lets the offline browser demo send its simulated events through the same
// verify-and-parse path as a webhook. The server uses its own MOCK_WEBHOOK_SECRET (Phase 9).
export const OFFLINE_DEMO_SECRET = 'offline-demo-only';
const TOLERANCE_SECONDS = 300;
const BASE32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export const randomBytes = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
// Unbiased: both alphabets divide 256.
export const randomCode = (length, alphabet = BASE32, bytes = randomBytes) => [...bytes(length)].map(b => alphabet[b % alphabet.length]).join('');
export const newReference = (bytes = randomBytes) => `KH${randomCode(10, BASE32, bytes)}`;
export const newToken = (bytes = randomBytes) => randomCode(32, BASE64URL, bytes);
export const simulatedUtr = (bytes = randomBytes) => `SIM${[...bytes(9)].map(b => b % 10).join('')}`;
export const isSimulated = utr => typeof utr === 'string' && utr.startsWith('SIM');

export function createPaymentLink({ request, origin }) {
  const shortUrl = `${origin}/pay/?t=${request.token}`;
  return { providerRef: `mock_${request.referenceId}`, shortUrl, upiUri: null, qrPayload: shortUrl };
}

// A provider-shaped event for the demo console: the full amount due, half of it (to the rupee), or money from an
// unknown payer with no reference. A duplicate is the previous event again, with the same event id.
export function simulateEvent({ preset, referenceId = null, due = 0, amount, now, bytes = randomBytes }) {
  const paise = preset === 'full' ? due : preset === 'partial' ? Math.max(100, Math.floor(due / 200) * 100) : amount;
  if (!Number.isSafeInteger(paise) || paise < 1) throw new Error('Nothing is due on this link.');
  return {
    provider: PROVIDER, eventId: `evt_${randomCode(16, BASE32, bytes)}`, type: 'payment.captured',
    referenceId: preset === 'unknown' ? null : referenceId, utr: simulatedUtr(bytes), amountPaise: paise,
    payerVpaMasked: preset === 'unknown' ? 'un****@mock' : 'cu****@mock', occurredAt: now.toISOString(),
  };
}

const hex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
async function hmac(secret, text) {
  const subtle = globalThis.crypto.subtle, encoder = new TextEncoder();
  const key = await subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle.sign('HMAC', key, encoder.encode(text)));
}
export async function signEvent(event, secret, timestamp) {
  const rawBody = JSON.stringify(event);
  return { rawBody, headers: { 'x-mock-signature': `t=${timestamp},v1=${await hmac(secret, `${timestamp}.${rawBody}`)}` } };
}
// True only for an unmodified body signed with this secret within five minutes of now (seconds).
export async function verifyWebhook(rawBody, headers, secret, nowSeconds) {
  const header = typeof headers?.get === 'function' ? headers.get('x-mock-signature') : headers?.['x-mock-signature'];
  const m = /^t=(\d{9,11}),v1=([0-9a-f]{64})$/u.exec(header ?? '');
  if (!m || typeof rawBody !== 'string' || Math.abs(nowSeconds - Number(m[1])) > TOLERANCE_SECONDS) return false;
  const expected = await hmac(secret, `${m[1]}.${rawBody}`);
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ m[2].charCodeAt(i);
  return difference === 0;
}

const TYPES = ['payment.captured', 'link.paid', 'payment.failed', 'refund.processed'];
// NormalizedEvent → the fields reconciliation uses. Anything unexpected is rejected, never guessed.
export function parseEvent(rawBody) {
  let value;
  try { value = JSON.parse(rawBody); } catch { throw new Error('Unreadable payment event.'); }
  const { provider, eventId, type, referenceId, utr, amountPaise, payerVpaMasked, occurredAt } = value ?? {};
  if (provider !== PROVIDER || typeof eventId !== 'string' || !/^evt_[A-Z0-9]{8,40}$/u.test(eventId) || !TYPES.includes(type)
    || !(referenceId === null || (typeof referenceId === 'string' && /^KH[A-Z0-9]{8,30}$/u.test(referenceId)))
    || !(utr === null || (typeof utr === 'string' && /^[A-Z0-9]{6,35}$/u.test(utr))) || !Number.isSafeInteger(amountPaise) || amountPaise < 1 || amountPaise > 1_000_000_000
    || !(payerVpaMasked === null || (typeof payerVpaMasked === 'string' && payerVpaMasked.length <= 60)) || typeof occurredAt !== 'string' || !Number.isFinite(Date.parse(occurredAt))) throw new Error('Invalid payment event.');
  return { provider, eventId, type, referenceId, utr, amount: amountPaise, payerVpaMasked, occurredAt: new Date(occurredAt).toISOString() };
}

// ---- Payouts (plan section 6.5).
export const PAYOUT_EVENT_TYPES = ['payout.processed', 'payout.failed', 'payout.reversed'];
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/u;
// Typed bank or UPI details become a rail token and a masked label. The full account number or UPI ID is handed to
// the rail only (here: dropped), never saved in the khata or logged.
export function registerBeneficiary({ kind, vpa, account, ifsc }, bytes = randomBytes) {
  const ref = `ben_mock_${randomCode(16, BASE32, bytes)}`;
  if (kind === 'upi') {
    const id = String(vpa ?? '').trim();
    if (!isVpa(id)) throw new Error('Enter a UPI ID like name@bank.');
    return { kind, ref, label: maskVpa(id) };
  }
  if (kind !== 'bank') throw new Error('Choose UPI ID or bank account.');
  const number = String(account ?? '').replace(/\s+/gu, ''), code = String(ifsc ?? '').trim().toUpperCase();
  if (!/^\d{6,18}$/u.test(number)) throw new Error('An account number is 6–18 digits.');
  if (!IFSC.test(code)) throw new Error('An IFSC is 11 characters, like ABCD0123456.');
  return { kind, ref, label: `A/c ••${number.slice(-4)} · ${code}` };
}

// The payout id is the idempotency key: asking again with the same id returns the payout already created, so a retry
// after a timeout can't pay twice. shortcut: kept in this page's memory; the server rail (Phase 9) keeps it durably.
export function createPayoutRail() {
  const sent = new Map();
  return {
    createPayout({ payoutId, amount, mode, beneficiaryRef, fail = false }) {
      if (sent.has(payoutId)) return { ...sent.get(payoutId), created: false };
      const payout = { providerPayoutId: `mpo_${payoutId}`.slice(0, 80), payoutId, amount, mode, beneficiaryRef, outcome: fail ? 'failed' : 'processed' };
      sent.set(payoutId, payout);
      return { ...payout, created: true };
    },
    get size() { return sent.size; },
  };
}
// The rail's notice about a payout: processed (with a SIM UTR), failed, or reversed by the bank after processing.
export function payoutEvent({ payout, type = payout.outcome === 'failed' ? 'payout.failed' : 'payout.processed', utr = null, now, bytes = randomBytes }) {
  return {
    provider: PROVIDER, eventId: `evt_${randomCode(16, BASE32, bytes)}`, type, payoutId: payout.payoutId,
    utr: type === 'payout.processed' ? simulatedUtr(bytes) : type === 'payout.reversed' ? utr : null, amountPaise: payout.amount,
    failureReason: type === 'payout.failed' ? 'Beneficiary bank declined (simulated)' : null, occurredAt: now.toISOString(),
  };
}
export function parsePayoutEvent(rawBody) {
  let value;
  try { value = JSON.parse(rawBody); } catch { throw new Error('Unreadable payout event.'); }
  const { provider, eventId, type, payoutId, utr, amountPaise, failureReason, occurredAt } = value ?? {};
  if (provider !== PROVIDER || typeof eventId !== 'string' || !/^evt_[A-Z0-9]{8,40}$/u.test(eventId) || !PAYOUT_EVENT_TYPES.includes(type)
    || typeof payoutId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:_-]{0,79}$/u.test(payoutId) || !(utr === null || (typeof utr === 'string' && /^[A-Z0-9]{6,35}$/u.test(utr)))
    || !Number.isSafeInteger(amountPaise) || amountPaise < 1 || amountPaise > 1_000_000_000 || !(failureReason === null || (typeof failureReason === 'string' && failureReason.length <= 120 && !/\p{Cc}/u.test(failureReason)))
    || typeof occurredAt !== 'string' || !Number.isFinite(Date.parse(occurredAt))) throw new Error('Invalid payout event.');
  return { provider, eventId, type, payoutId, utr, amount: amountPaise, failureReason, occurredAt: new Date(occurredAt).toISOString() };
}
