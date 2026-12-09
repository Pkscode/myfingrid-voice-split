import { money } from '../domain.js';
import { KhataError, outstanding, payeeFor, payoutMode, COOLOFF_HOURS, DAILY_PAYOUT_CAP, UPI_PAYOUT_MAX } from './khata-domain.js';
import { verifyWebhook, parsePayoutEvent, isSimulated } from './mock-rail.js';

// Vendor payouts with two-step approval (plan sections 6.5 and 8.4). Pure functions: each returns the khata save to
// commit. Voice only queues; approval happens on the Payouts screen after the app PIN (pin.js), never by voice.
export const MODE_LABELS = { upi: 'UPI', imps: 'IMPS', neft: 'NEFT' };
export const BATCH_MAX = 5;
export const LIVE = ['pending_approval', 'approved', 'processing'];
const indiaDay = instant => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
const indiaTime = instant => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(instant));
const safeId = (prefix, id) => `${prefix}-${id}`.slice(0, 80);
const versionOf = (state, partyId) => ({ [partyId]: state.parties.find(p => p.id === partyId).version });
const nameOf = (state, partyId) => state.parties.find(p => p.id === partyId)?.displayName ?? 'This vendor';

// Why a queued payout can't be approved now, or null when it can.
export function approvalProblem(state, payout, now) {
  if (payout.status !== 'pending_approval') return 'Already handled.';
  const payee = payeeFor(state, payout.partyId);
  if (!payee) return 'No saved bank or UPI details. Add them under Vendor bank and UPI details.';
  const ready = Date.parse(payee.addedAt) + COOLOFF_HOURS * 3_600_000;
  if (now.getTime() < ready) return `New bank details: payouts open ${indiaTime(ready)} (24-hour safety wait).`;
  if (!payoutMode(payee, payout.amount)) return `UPI payouts are up to ${money(UPI_PAYOUT_MAX)}. Save bank details to pay ${money(payout.amount)}.`;
  return null;
}
export const approvedOn = (state, day) => state.payouts.reduce((sum, p) => p.approvedAt && p.status !== 'failed' && indiaDay(p.approvedAt) === day ? sum + p.amount : sum, 0);
export const capLeft = (state, now) => Math.max(0, DAILY_PAYOUT_CAP - approvedOn(state, indiaDay(now)));

// One approval for 1–5 queued payouts (a batch when more than one). Call only after the app PIN was verified.
export function approvePayouts(state, ids, { now, newId }) {
  if (!Array.isArray(ids) || !ids.length || ids.length > BATCH_MAX || new Set(ids).size !== ids.length) throw new KhataError('invalid', `Choose 1–${BATCH_MAX} payouts to approve.`);
  const payouts = ids.map(id => state.payouts.find(p => p.id === id));
  for (const payout of payouts) {
    const problem = payout ? approvalProblem(state, payout, now) : 'Payout not found.';
    if (problem) throw new KhataError('payout', `${payout ? nameOf(state, payout.partyId) : 'Payout'}: ${problem}`);
  }
  const total = payouts.reduce((sum, p) => sum + p.amount, 0), left = capLeft(state, now);
  if (total > left) throw new KhataError('cap', `Today's payout limit is ${money(DAILY_PAYOUT_CAP)}; ${money(left)} is left. Approve fewer payouts.`);
  const approvedAt = now.toISOString(), batchId = payouts.length > 1 ? safeId('batch', newId()) : undefined;
  return {
    requestId: safeId('approve', newId()),
    payoutUpdates: payouts.map(p => {
      const payee = payeeFor(state, p.partyId);
      return { payoutId: p.id, status: 'approved', mode: payoutMode(payee, p.amount), payeeId: payee.id, payeeLabel: payee.label, approvedAt, ...(batchId ? { batchId } : {}) };
    }),
  };
}
export const cancelPayout = (payoutId, now) => ({ requestId: safeId('cancel', payoutId), payoutUpdates: [{ payoutId, status: 'cancelled', closedAt: now.toISOString() }] });
// The rail accepted the payout. Its id was the idempotency key, so sending it again returns the same payout.
export const markProcessing = (payoutId, providerPayoutId) => ({ requestId: safeId('sent', payoutId), payoutUpdates: [{ payoutId, status: 'processing', providerPayoutId }] });

// Batch settle: each vendor's dues not yet covered by a queued or running payout, largest first (at most 5 lines).
// roleTag limits it to vendors with that tag, as in “saare distributors ko settle karo”.
export function dueLines(state, { roleTag = null } = {}) {
  return state.parties.filter(p => ['vendor', 'both'].includes(p.kind) && (!roleTag || p.roleTags.includes(roleTag))).map(p => {
    const covered = state.payouts.reduce((sum, x) => x.partyId === p.id && LIVE.includes(x.status) ? sum + x.amount : sum, 0);
    return { partyId: p.id, displayName: p.displayName, amount: outstanding(state, p.id, 'payable') - covered };
  }).filter(line => line.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, BATCH_MAX);
}
export function queuePayouts(state, lines, { now, newId, source = 'manual' }) {
  if (!lines.length || lines.length > BATCH_MAX) throw new KhataError('invalid', 'Nothing to queue.');
  const createdAt = now.toISOString(), requestedOn = indiaDay(now);
  return { requestId: safeId('queue', newId()), payouts: lines.map(line => ({ id: safeId('q', newId()), partyId: line.partyId, amount: line.amount, requestedOn, createdAt, source })) };
}

// A rail notice → the save that records it. Repeats and out-of-order notices change nothing; a failure never
// touches the ledger. processed saves a payment_made entry (settling the vendor's dues oldest first).
export function matchPayoutEvent(state, event, { now }) {
  const payout = state.payouts.find(p => p.id === event.payoutId);
  const none = status => ({ status, payout: payout ?? null, save: null });
  if (!payout || payout.amount !== event.amount) return none('ignored');
  const createdAt = now.toISOString(), occurredOn = indiaDay(event.occurredAt);
  if (event.type === 'payout.processed') {
    if (['processed', 'reversed'].includes(payout.status)) return none('repeat');
    if (payout.status !== 'processing' || !event.utr) return none('ignored');
    const entry = { id: safeId('pm', payout.id), type: 'payment_made', partyId: payout.partyId, amount: payout.amount, occurredOn, createdAt, source: isSimulated(event.utr) ? 'simulation' : 'webhook',
      method: payout.mode === 'upi' ? 'upi' : 'bank', utr: event.utr, description: `Payout · ${MODE_LABELS[payout.mode]} · ${payout.payeeLabel}` };
    return { status: 'processed', payout, save: { requestId: safeId('paid', payout.id), entries: [entry], payoutUpdates: [{ payoutId: payout.id, status: 'processed', utr: event.utr, entryId: entry.id, closedAt: event.occurredAt }], expectedVersions: versionOf(state, payout.partyId) } };
  }
  if (event.type === 'payout.failed') {
    if (payout.status === 'failed') return none('repeat');
    if (!['approved', 'processing'].includes(payout.status)) return none('ignored');
    return { status: 'failed', payout, save: { requestId: safeId('failed', payout.id), payoutUpdates: [{ payoutId: payout.id, status: 'failed', failureReason: event.failureReason ?? 'Failed at the bank', closedAt: event.occurredAt }] } };
  }
  if (payout.status === 'reversed') return none('repeat');
  if (payout.status !== 'processed' || event.utr !== payout.utr) return none('ignored');
  const original = state.entries.find(e => e.id === payout.entryId);
  const reversal = { id: safeId('rev', payout.id), type: 'reversal', reversesId: original.id, partyId: payout.partyId, amount: payout.amount, occurredOn, createdAt, source: original.source, description: 'Payout reversed by the bank' };
  return { status: 'reversed', payout, save: { requestId: safeId('reversed', payout.id), entries: [reversal], payoutUpdates: [{ payoutId: payout.id, status: 'reversed' }], expectedVersions: versionOf(state, payout.partyId) } };
}
export async function receivePayoutWebhook(state, rawBody, headers, { secret, now }) {
  if (!await verifyWebhook(rawBody, headers, secret, Math.floor(now.getTime() / 1000))) throw new KhataError('signature', 'Payout event signature is not valid.');
  const event = parsePayoutEvent(rawBody);
  return { event, ...matchPayoutEvent(state, event, { now }) };
}

// Typed payout details for a vendor: the rail's token and a masked label only. They wait 24 hours before use.
export function addPayee(state, partyId, beneficiary, { now, newId }) {
  const party = state.parties.find(p => p.id === partyId);
  if (!party || !['vendor', 'both'].includes(party.kind)) throw new KhataError('party', 'Bank and UPI details are for vendors.');
  return { requestId: safeId('payee', newId()), payees: [{ id: safeId('payee', newId()), partyId, kind: beneficiary.kind, label: beneficiary.label, ref: beneficiary.ref, addedAt: now.toISOString(), source: 'manual' }] };
}
