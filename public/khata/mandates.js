import { money } from '../domain.js';
import { KhataError, afaLimit, NOTICE_HOURS } from './khata-domain.js';
import { randomBytes, randomCode, simulatedUtr } from './mock-rail.js';
import { createPaymentRequest } from './reconcile.js';
import { addDays } from './due-dates.js';
import { shortDate } from './khata-words.js';

// UPI AutoPay, mocked (plan sections 6.4 and 8.5; Phase 11 stretch). Pure functions: each returns the khata save to
// commit, like payouts.js. The ledger rules (24-hour notice, the no-PIN limit, forward-only status) live in
// khata-domain.js, so a save built any other way is refused the same way.
const HOUR_MS = 3_600_000;
const indiaDay = instant => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
const indiaTime = instant => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(instant));
const safeId = (prefix, id) => `${prefix}-${id}`.slice(0, 80);
const pad = n => String(n).padStart(2, '0');
export const openNotice = mandate => mandate.debits.find(d => d.status === 'notified') ?? null;

// The next debit date on the mandate's day, strictly after `day` (so the notice comes at least a day before), or null
// once the mandate has ended.
export function nextDueOn(mandate, day) {
  let [year, month] = day.split('-').map(Number);
  for (let i = 0; i < 400; i++) {
    const candidate = `${year}-${pad(month)}-${pad(mandate.dayOfMonth)}`;
    if (candidate > mandate.endsOn) return null;
    if (candidate > day && candidate >= mandate.startsOn && !mandate.debits.some(d => d.dueOn === candidate && d.status !== 'withdrawn')) return candidate;
    month += 1; if (month > 12) { month = 1; year += 1; }
  }
  return null;
}

// A monthly AutoPay for a customer, for one year from today. It starts as created: the customer still has to approve it.
export function createMandate(state, partyId, { amount, dayOfMonth, category = 'general', now, newId, bytes = randomBytes }) {
  const party = state.parties.find(p => p.id === partyId);
  if (!party || !['customer', 'both'].includes(party.kind)) throw new KhataError('party', 'AutoPay is for customers.');
  if ((state.mandates ?? []).some(m => m.partyId === partyId && ['created', 'authorized', 'paused'].includes(m.status))) throw new KhataError('mandate-exists', `${party.displayName} already has an AutoPay. Cancel it first.`);
  const startsOn = indiaDay(now);
  const mandate = { id: safeId('md', newId()), partyId, reference: `MD${randomCode(10, undefined, bytes)}`, amount, dayOfMonth, category, startsOn, endsOn: addDays(startsOn, 365), createdAt: now.toISOString(), source: 'manual', status: 'created', debits: [] };
  return { mandate, save: { requestId: safeId('mandate', mandate.id), mandates: [mandate] } };
}

// Each action has its own request id, so approving and resuming in the same millisecond are still two saves.
const move = (action, mandate, status, now, extra = {}) => ({ requestId: safeId(`${action}-${now.getTime()}`, mandate.id), mandateUpdates: [{ mandateId: mandate.id, status, at: now.toISOString(), ...extra }] });
// The customer approves once in their UPI app with their PIN (simulated on the demo console).
export const authorizeMandate = (mandate, now) => move('approve', mandate, 'authorized', now, { authorizedAt: now.toISOString() });
export const pauseMandate = (mandate, now) => move('pause', mandate, 'paused', now);
export const resumeMandate = (mandate, now) => move('resume', mandate, 'authorized', now);
export const revokeMandate = (mandate, now) => move('cancel', mandate, 'revoked', now, { closedAt: now.toISOString() });

// The pre-debit notice for the next debit (at least a day before, so the debit runs 24+ hours later). Above the no-PIN
// limit, the debit is never run: a pay link for what the customer owes goes out instead. Past the end date, the
// mandate ends.
export function noticeDebit(state, mandate, { now, newId, bytes = randomBytes }) {
  if (mandate.status !== 'authorized') throw new KhataError('mandate-state', 'AutoPay needs the customer’s approval first, and must not be paused.');
  if (openNotice(mandate)) throw new KhataError('mandate-state', 'A notice is already out for the next debit.');
  const dueOn = nextDueOn(mandate, indiaDay(now));
  if (!dueOn) return { ended: true, save: move('end', mandate, 'expired', now, { closedAt: now.toISOString() }) };
  const debit = { id: safeId('dd', newId()), dueOn, amount: mandate.amount, notifiedAt: now.toISOString(), status: 'notified' };
  if (mandate.amount <= afaLimit(mandate.category)) return { debit, save: { requestId: safeId('notice', debit.id), mandateUpdates: [{ mandateId: mandate.id, debit }] } };
  const { paymentRequest, save } = createPaymentRequest(state, mandate.partyId, { now, newId, bytes, source: 'manual' });
  const linked = { ...debit, status: 'link', requestId: paymentRequest.id };
  return { debit: linked, paymentRequest, save: { requestId: safeId('notice', debit.id), ...(save ? { paymentRequests: save.paymentRequests } : {}), mandateUpdates: [{ mandateId: mandate.id, debit: linked }] } };
}

// When the noticed debit may run: on its day and at least 24 hours after the notice.
export function runsFrom(debit) {
  const dayStart = Date.parse(`${debit.dueOn}T00:00:00+05:30`);
  return new Date(Math.max(dayStart, Date.parse(debit.notifiedAt) + NOTICE_HOURS * HOUR_MS));
}
export const runProblem = (mandate, debit, now) => mandate.status !== 'authorized' ? 'This AutoPay is not active.'
  : now < runsFrom(debit) ? `The debit can run from ${indiaTime(runsFrom(debit))} (24-hour notice).` : null;

// The bank's (simulated) answer for the noticed debit. Success saves a UPI payment with a SIM UTR that settles the
// customer's udhaar oldest first; failure changes no balance.
export function debitResult(state, mandate, { outcome, now, bytes = randomBytes }) {
  const debit = openNotice(mandate);
  if (!debit) throw new KhataError('mandate-state', 'No debit is waiting to run.');
  const problem = runProblem(mandate, debit, now);
  if (problem) throw new KhataError('notice', problem);
  const closedAt = now.toISOString(), requestId = safeId(`debit-${outcome}`, debit.id);
  if (outcome !== 'success') return { requestId, mandateUpdates: [{ mandateId: mandate.id, debitId: debit.id, status: 'failed', closedAt }] };
  const party = state.parties.find(p => p.id === mandate.partyId), utr = simulatedUtr(bytes);
  const entry = { id: safeId('autopay', debit.id), type: 'payment_received', partyId: mandate.partyId, amount: debit.amount, occurredOn: indiaDay(now), createdAt: closedAt, source: 'simulation', method: 'upi', utr, reference: mandate.reference, description: 'AutoPay' };
  return { requestId, entries: [entry], expectedVersions: { [party.id]: party.version }, mandateUpdates: [{ mandateId: mandate.id, debitId: debit.id, status: 'success', entryId: entry.id, utr, closedAt }] };
}

// One line for the screen: what the AutoPay is doing now.
export function mandateLine(mandate, now) {
  const limit = afaLimit(mandate.category), debit = openNotice(mandate), last = mandate.debits.at(-1);
  const base = `${money(mandate.amount)} on day ${mandate.dayOfMonth} of each month · ${mandate.reference}`;
  if (mandate.status === 'created') return `${base} · waiting for the customer to approve with their UPI PIN.`;
  if (mandate.status === 'paused') return `${base} · paused.`;
  if (mandate.status === 'revoked') return `${base} · cancelled.`;
  if (mandate.status === 'expired') return `${base} · ended.`;
  if (debit) return `${base} · notice sent. ${runProblem(mandate, debit, now) ?? 'The debit can run now.'}`;
  if (last?.status === 'link') return `${base} · above ${money(limit)}, so a pay link went out instead of a debit.`;
  if (last) return `${base} · last debit ${last.status === 'success' ? 'paid' : last.status === 'withdrawn' ? 'withdrawn' : 'failed'} (${shortDate(last.dueOn)}).`;
  return `${base} · approved. Send the pre-debit notice for the next debit.`;
}
