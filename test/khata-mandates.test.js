import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedKhata } from '../public/khata/khata-seed.js';
import { commitKhata, validateKhataState, KhataError } from '../public/khata/khata-domain.js';
import { upgradeKhata } from '../public/khata/khata-store.js';
import { createMandate, authorizeMandate, pauseMandate, resumeMandate, revokeMandate, noticeDebit, debitResult, runsFrom, mandateLine, openNotice, nextDueOn } from '../public/khata/mandates.js';
import { remindersDue } from '../public/khata/summary.js';

// Fictional demo shop; 12:00 noon IST on 8 Dec 2026.
const NOW = new Date('2026-12-08T06:30:00Z'), at = iso => new Date(iso);
function counter() { let next = 0; return n => Uint8Array.from({ length: n }, () => (next++ * 37 + 11) % 256); }
function setup() { let n = 0; return { state: seedKhata(NOW), newId: () => `t${++n}`, bytes: counter() }; }
const mandateOf = (state, id) => state.mandates.find(m => m.id === id);
const balance = (state, id) => state.parties.find(p => p.id === id).balance;
const roundTrip = state => validateKhataState(JSON.parse(JSON.stringify(state)));
function approved(s, options = {}) {
  const { mandate, save } = createMandate(s.state, 'sharma-traders', { amount: 800000, dayOfMonth: 10, now: NOW, newId: s.newId, bytes: s.bytes, ...options });
  let state = commitKhata(s.state, save);
  state = commitKhata(state, authorizeMandate(mandateOf(state, mandate.id), NOW));
  return { state, id: mandate.id };
}

test('AutoPay lifecycle: approve, notice a day ahead, run 24 hours later, money settles udhaar', () => {
  const s = setup();
  const { mandate, save } = createMandate(s.state, 'sharma-traders', { amount: 800000, dayOfMonth: 10, now: NOW, newId: s.newId, bytes: s.bytes });
  assert.match(mandate.reference, /^MD[A-Z0-9]{10}$/u);
  let state = commitKhata(s.state, save);
  assert.match(mandateLine(mandateOf(state, mandate.id), NOW), /waiting for the customer to approve with their UPI PIN/u);
  assert.throws(() => noticeDebit(state, mandateOf(state, mandate.id), { now: NOW, newId: s.newId }), /approval first/u);
  state = commitKhata(state, authorizeMandate(mandateOf(state, mandate.id), NOW));
  const notice = noticeDebit(state, mandateOf(state, mandate.id), { now: NOW, newId: s.newId });
  assert.deepEqual([notice.debit.dueOn, notice.debit.status], ['2026-12-10', 'notified']);
  state = commitKhata(state, notice.save);
  const m = mandateOf(state, mandate.id);
  assert.equal(runsFrom(openNotice(m)).toISOString(), '2026-12-09T18:30:00.000Z', 'midnight IST on the 10th, which is 24+ hours after the notice');
  assert.throws(() => debitResult(state, m, { outcome: 'success', now: at('2026-12-09T12:00:00Z') }), error => error.code === 'notice' && /can run from 10 Dec/u.test(error.message));
  const before = balance(state, 'sharma-traders');
  state = commitKhata(state, debitResult(state, m, { outcome: 'success', now: at('2026-12-10T04:30:00Z'), bytes: s.bytes }));
  assert.equal(balance(state, 'sharma-traders'), before - 800000);
  const entry = state.entries.at(-1);
  assert.deepEqual([entry.type, entry.method, entry.source, entry.reference, entry.occurredOn], ['payment_received', 'upi', 'simulation', mandate.reference, '2026-12-10']);
  assert.match(entry.utr, /^SIM\d{9}$/u);
  assert.equal(mandateOf(state, mandate.id).debits[0].status, 'success');
  assert.match(mandateLine(mandateOf(state, mandate.id), NOW), /last debit paid \(10 Dec 2026\)/u);
  roundTrip(state);
  // The next notice is for next month's date.
  assert.equal(noticeDebit(state, mandateOf(state, mandate.id), { now: at('2026-12-10T05:00:00Z'), newId: s.newId }).debit.dueOn, '2027-01-10');
});

test('above ₹15,000 a debit is never run: a pay link goes out instead (₹1,00,000 only for the special categories)', () => {
  const s = setup(), { state, id } = approved(s, { amount: 2_000_000 });
  const notice = noticeDebit(state, mandateOf(state, id), { now: NOW, newId: s.newId, bytes: s.bytes });
  assert.equal(notice.debit.status, 'link');
  const saved = commitKhata(state, notice.save);
  const link = saved.paymentRequests.at(-1);
  assert.deepEqual([link.id, link.partyId], [notice.debit.requestId, 'sharma-traders']);
  assert.equal(openNotice(mandateOf(saved, id)), null, 'nothing waits to be debited');
  assert.match(mandateLine(mandateOf(saved, id), NOW), /above ₹15,000, so a pay link went out instead/u);
  roundTrip(saved);
  const insured = setup(), special = approved(insured, { amount: 2_000_000, category: 'insurance' });
  assert.equal(noticeDebit(special.state, mandateOf(special.state, special.id), { now: NOW, newId: insured.newId }).debit.status, 'notified');
});

test('the ledger refuses debits without a day’s notice, early runs, mismatched entries and backward moves', () => {
  const s = setup(), { state, id } = approved(s, { dayOfMonth: 9 });
  const refuse = (request, pattern) => assert.throws(() => commitKhata(state, { requestId: 'bad', ...request }), error => error instanceof KhataError && pattern.test(error.message));
  const debit = { id: 'dd-x', dueOn: '2026-12-08', amount: 800000, notifiedAt: NOW.toISOString(), status: 'notified' };
  refuse({ mandateUpdates: [{ mandateId: id, debit }] }, /notice at least a day before/u);
  refuse({ mandateUpdates: [{ mandateId: id, debit: { ...debit, dueOn: '2026-12-10' } }] }, /mandate’s day/u);
  refuse({ mandateUpdates: [{ mandateId: id, debit: { ...debit, dueOn: '2026-12-09', amount: 100 } }] }, /Invalid AutoPay debit/u);
  refuse({ mandateUpdates: [{ mandateId: id, debit: { ...debit, dueOn: '2026-12-09', status: 'link', requestId: 'pr-x' } }] }, /no-PIN limit/u);
  // Noticed at 11 pm IST on the 8th for the 9th: running at 1 am on the 9th is too soon, even when built by hand.
  const late = commitKhata(state, { requestId: 'late-notice', mandateUpdates: [{ mandateId: id, debit: { ...debit, dueOn: '2026-12-09', notifiedAt: '2026-12-08T17:30:00.000Z' } }] });
  const run = (closedAt, entryAmount = 800000) => commitKhata(late, { requestId: 'run', entries: [{ id: 'pay-x', type: 'payment_received', partyId: 'sharma-traders', amount: entryAmount, occurredOn: '2026-12-09', createdAt: closedAt, source: 'simulation', method: 'upi', utr: 'SIM123456789', reference: mandateOf(late, id).reference }], expectedVersions: { 'sharma-traders': late.parties.find(p => p.id === 'sharma-traders').version }, mandateUpdates: [{ mandateId: id, debitId: 'dd-x', status: 'success', entryId: 'pay-x', utr: 'SIM123456789', closedAt }] });
  assert.throws(() => run('2026-12-08T19:30:00.000Z'), /at least 24 hours after its notice/u);
  assert.throws(() => run('2026-12-09T18:00:00.000Z', 700000), /match its payment entry/u);
  roundTrip(run('2026-12-09T18:00:00.000Z'));
  const revoked = commitKhata(state, revokeMandate(mandateOf(state, id), NOW));
  assert.throws(() => commitKhata(revoked, resumeMandate(mandateOf(revoked, id), NOW)), /already revoked/u);
  assert.throws(() => createMandate(state, 'abc-distributors', { amount: 100000, dayOfMonth: 5, now: NOW, newId: () => 'v1' }), /for customers/u);
  assert.throws(() => createMandate(state, 'sharma-traders', { amount: 100000, dayOfMonth: 5, now: NOW, newId: () => 'v2' }), /already has an AutoPay/u);
  const { authorizedAt: _approved, ...plain } = mandateOf(state, id);
  assert.throws(() => commitKhata(state, { requestId: 'v3', mandates: [{ ...plain, id: 'md-v3', reference: 'MDZZZZZZZZZZ', status: 'created', partyId: 'abc-distributors' }] }), /AutoPay is for customers/u, 'a hand-built save is refused too');
});

test('pausing or cancelling withdraws an open notice; resuming can notice the same date again; the mandate ends after a year', () => {
  const s = setup();
  let { state, id } = approved(s);
  state = commitKhata(state, noticeDebit(state, mandateOf(state, id), { now: NOW, newId: s.newId }).save);
  state = commitKhata(state, pauseMandate(mandateOf(state, id), at('2026-12-08T08:00:00Z')));
  assert.deepEqual(mandateOf(state, id).debits.map(d => d.status), ['withdrawn']);
  assert.throws(() => debitResult(state, mandateOf(state, id), { outcome: 'success', now: at('2026-12-10T05:00:00Z') }), /No debit is waiting/u);
  state = commitKhata(state, resumeMandate(mandateOf(state, id), at('2026-12-08T09:00:00Z')));
  const again = noticeDebit(state, mandateOf(state, id), { now: at('2026-12-08T09:00:00Z'), newId: s.newId });
  assert.equal(again.debit.dueOn, '2026-12-10');
  state = commitKhata(state, again.save);
  state = commitKhata(state, debitResult(state, mandateOf(state, id), { outcome: 'failed', now: at('2026-12-10T05:00:00Z') }));
  assert.deepEqual(mandateOf(state, id).debits.map(d => d.status), ['withdrawn', 'failed']);
  assert.match(mandateLine(mandateOf(state, id), NOW), /last debit failed/u);
  roundTrip(state);
  assert.equal(nextDueOn(mandateOf(state, id), '2027-12-09'), null);
  const ended = noticeDebit(state, mandateOf(state, id), { now: at('2027-12-11T05:00:00Z'), newId: s.newId });
  assert.equal(ended.ended, true);
  assert.equal(mandateOf(commitKhata(state, ended.save), id).status, 'expired');
  const cancelled = commitKhata(state, revokeMandate(mandateOf(state, id), NOW));
  assert.equal(mandateOf(cancelled, id).status, 'revoked');
  roundTrip(cancelled);
});

test('khatas saved before AutoPay gain an empty list and still open', () => {
  const { mandates, ...old } = seedKhata(NOW);
  assert.deepEqual(mandates, []);
  assert.deepEqual(validateKhataState(upgradeKhata(JSON.parse(JSON.stringify(old)), NOW)).mandates, []);
  assert.throws(() => validateKhataState(old), /unsupported format/u);
});

test('reminders list customers due in 2 days, today, or 1 or 7 days overdue; never vendors or settled udhaar', () => {
  const state = seedKhata(NOW), rows = day => remindersDue(state, day).map(r => [r.partyId, r.label, r.amount]);
  assert.deepEqual(rows('2026-12-08'), [['ramesh', 'Overdue · 7 days', 300000]]);
  assert.deepEqual(rows('2026-12-09'), [['sharma-traders', 'Due in 2 days', 1800000]]);
  assert.deepEqual(rows('2026-12-11'), [['sharma-traders', 'Due today', 1800000]]);
  assert.deepEqual(rows('2026-12-12'), [['sharma-traders', 'Overdue · 1 day', 1800000]]);
  // Pooja part paid ₹4,000 of ₹8,500: the reminder asks only for what is still open.
  assert.deepEqual(rows('2026-12-21'), [['pooja-stores', 'Due in 2 days', 450000]]);
  // The vendor's ₹40,000 due on 13 Dec is money the shop owes, so it never appears.
  assert.deepEqual(rows('2026-12-13'), []);
});
