import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalKhataStore, KHATA_KEY } from '../public/khata/khata-store.js';
import { KhataFlow } from '../public/khata/khata-flow.js';
import { validateKhataState, commitKhata, KhataError } from '../public/khata/khata-domain.js';
import { upiUri, maskVpa, isVpa } from '../public/khata/upi.js';
import * as rail from '../public/khata/mock-rail.js';
import { requestStatus, createPaymentRequest, reminder, matchEvent, receiveWebhook, acceptEvent, ignoreEvent, inbox } from '../public/khata/reconcile.js';
import { createRail } from '../lib/payments/rail.js';

const NOW = new Date('2026-12-08T06:30:00Z'), TODAY = '2026-12-08', SECONDS = Math.floor(NOW.getTime() / 1000);
const SECRET = rail.OFFLINE_DEMO_SECRET;
function memory() { const values = new Map(); return { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) }; }
function setup() {
  const storage = memory(), store = new LocalKhataStore(storage, () => NOW);
  store.load();
  let n = 0;
  return { storage, store, newId: () => `t${++n}` };
}
const balance = (store, id) => store.state.parties.find(p => p.id === id).balance;
// Deterministic "random" bytes, so references, tokens and UTRs differ per call but repeat across runs.
function counter() { let next = 0; return n => Uint8Array.from({ length: n }, () => (next++ * 37 + 11) % 256); }
async function send(store, event, { secret = SECRET, at = SECONDS } = {}) {
  const signed = await rail.signEvent(event, secret, at);
  const result = await receiveWebhook(store.state, signed.rawBody, signed.headers, { secret: SECRET, now: NOW });
  if (result.save) store.commit(result.save);
  return result;
}
function link(store, partyId, newId) {
  const { paymentRequest, save } = createPaymentRequest(store.state, partyId, { now: NOW, newId });
  store.commit(save);
  return paymentRequest;
}

test('UPI deep links: encoded fields, valid IDs only, masked payer IDs', () => {
  assert.equal(upiUri({ vpa: 'demo.kirana@okmock', name: 'Demo Kirana & Co', amount: 450050, note: "Pooja's udhaar", reference: 'KHABCDEFGH23' }),
    'upi://pay?pa=demo.kirana%40okmock&pn=Demo%20Kirana%20%26%20Co&am=4500.50&cu=INR&tn=Pooja%27s%20udhaar&tr=KHABCDEFGH23');
  assert.equal(upiUri({ vpa: 'shop@okmock', name: '', amount: 100 }), 'upi://pay?pa=shop%40okmock&am=1.00&cu=INR');
  assert.throws(() => upiUri({ vpa: 'not a vpa', amount: 100 }), /valid UPI ID/);
  assert.throws(() => upiUri({ vpa: 'shop@okmock', amount: 0 }), /amount/);
  assert.equal(isVpa('a@b'), false);
  assert.equal(maskVpa('ramesh.k@okmock'), 'ra******@okmock');
  assert.equal(maskVpa('ab@okmock'), 'ab**@okmock');
  assert.equal(maskVpa('nope'), null);
});

test('mock rail: signed webhooks verify only unchanged, fresh and correctly signed', async () => {
  const bytes = counter();
  const event = rail.simulateEvent({ preset: 'full', referenceId: rail.newReference(bytes), due: 450000, now: NOW, bytes });
  assert.match(event.utr, /^SIM\d{9}$/);
  assert.match(event.eventId, /^evt_[A-Z0-9]{16}$/);
  const { rawBody, headers } = await rail.signEvent(event, SECRET, SECONDS);
  assert.equal(await rail.verifyWebhook(rawBody, headers, SECRET, SECONDS), true);
  assert.equal(await rail.verifyWebhook(rawBody, new Headers(headers), SECRET, SECONDS + 300), true, 'Headers objects and the edge of the window');
  assert.equal(await rail.verifyWebhook(rawBody, headers, SECRET, SECONDS + 301), false, 'stale');
  assert.equal(await rail.verifyWebhook(rawBody.replace('450000', '4500000'), headers, SECRET, SECONDS), false, 'altered amount');
  assert.equal(await rail.verifyWebhook(rawBody, headers, 'another-secret', SECONDS), false, 'wrong secret');
  assert.equal(await rail.verifyWebhook(rawBody, {}, SECRET, SECONDS), false, 'unsigned');
  assert.deepEqual(rail.parseEvent(rawBody), { provider: 'mock', eventId: event.eventId, type: 'payment.captured', referenceId: event.referenceId, utr: event.utr, amount: 450000, payerVpaMasked: 'cu****@mock', occurredAt: NOW.toISOString() });
  for (const change of [{ provider: 'razorpay' }, { amountPaise: 12.5 }, { amountPaise: 0 }, { type: 'payment.authorized' }, { referenceId: 'sharma' }, { utr: 'sim-123' }, { occurredAt: 'yesterday' }]) {
    assert.throws(() => rail.parseEvent(JSON.stringify({ ...event, ...change })), /Invalid payment event/, JSON.stringify(change));
  }
  assert.throws(() => rail.parseEvent('{'), /Unreadable/);
  assert.equal(rail.simulateEvent({ preset: 'partial', referenceId: event.referenceId, due: 450000, now: NOW, bytes }).amountPaise, 225000);
  assert.equal(rail.simulateEvent({ preset: 'partial', referenceId: event.referenceId, due: 150, now: NOW, bytes }).amountPaise, 100, 'at least one rupee');
  assert.equal(rail.simulateEvent({ preset: 'unknown', amount: 77700, now: NOW, bytes }).referenceId, null);
  assert.throws(() => rail.simulateEvent({ preset: 'full', due: 0, now: NOW }), /Nothing is due/);
  const pay = rail.createPaymentLink({ request: { token: 'a'.repeat(32), referenceId: event.referenceId }, origin: 'https://demo.example' });
  assert.equal(pay.shortUrl, `https://demo.example/pay/?t=${'a'.repeat(32)}`);
  assert.equal(pay.upiUri, null);
});

test('payment links cover the oldest open udhaar, are reused while open and expire after 7 days', () => {
  const { store, newId } = setup();
  const due = balance(store, 'sharma-traders');
  const request = link(store, 'sharma-traders', newId);
  assert.equal(request.amount, due);
  assert.match(request.referenceId, /^KH[A-Z0-9]{10}$/);
  assert.match(request.token, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(request.expiresOn, '2026-12-15');
  assert.deepEqual(requestStatus(store.state, request, TODAY), { status: 'open', paid: 0, due });
  assert.deepEqual(requestStatus(store.state, request, '2026-12-16'), { status: 'expired', paid: 0, due });
  const again = createPaymentRequest(store.state, 'sharma-traders', { now: NOW, newId });
  assert.equal(again.save, null, 'the same udhaar keeps its link');
  assert.equal(again.paymentRequest.referenceId, request.referenceId);
  assert.throws(() => createPaymentRequest(store.state, 'abc-distributors', { now: NOW, newId }), e => e.code === 'party');
  assert.throws(() => createPaymentRequest(store.state, 'missing', { now: NOW, newId }), e => e.code === 'party');
  // A link may only name its own customer's udhaar.
  const other = store.state.entries.find(e => e.partyId === 'ramesh' && e.type === 'credit_sale');
  assert.throws(() => commitKhata(store.state, { requestId: 'bad-link', paymentRequests: [{ ...request, id: 'pr-bad', referenceId: 'KHZZZZZZZZZZ', token: 'b'.repeat(32), entryIds: [other.id] }] }), KhataError);

  const text = reminder({ merchant: store.state.merchant, party: { displayName: 'Sharma Traders' }, due, link: 'https://demo.example/pay/?t=x' });
  assert.match(text.text, /^Namaste Sharma Traders ji, Demo Kirana Store ka ₹[\d,]+ baaki hai\. .*https:\/\/demo\.example\/pay\/\?t=x \(demo, simulated payment\)$/);
  assert.equal(text.whatsapp, `https://wa.me/?text=${encodeURIComponent(text.text)}`);
  assert.equal(text.sms, `sms:?&body=${encodeURIComponent(text.text)}`);
});

test('T1: partial then full payment settles the right udhaar; a repeat or reused UTR changes nothing', async () => {
  const { store, newId } = setup();
  const start = balance(store, 'sharma-traders');
  const request = link(store, 'sharma-traders', newId);
  const partial = rail.simulateEvent({ preset: 'partial', referenceId: request.referenceId, due: start, now: NOW });
  let result = await send(store, partial);
  assert.deepEqual([result.status, result.tier], ['applied', 'T1']);
  const paid = partial.amountPaise;
  assert.equal(balance(store, 'sharma-traders'), start - paid);
  assert.deepEqual(requestStatus(store.state, request, TODAY), { status: 'partially_paid', paid, due: start - paid });
  const entry = store.state.entries.find(e => e.id === result.record.entryId);
  assert.deepEqual([entry.type, entry.source, entry.method, entry.utr, entry.reference], ['payment_received', 'simulation', 'upi', partial.utr, request.referenceId]);

  const saved = store.raw;
  result = await send(store, partial);
  assert.deepEqual([result.status, result.save], ['repeat', null]);
  assert.equal(store.raw, saved, 'a repeated webhook is not saved again');
  result = await send(store, { ...partial, eventId: 'evt_SAMEUTR0001' });
  assert.deepEqual([result.status, result.tier], ['duplicate', 'T2']);
  assert.equal(balance(store, 'sharma-traders'), start - paid);

  const rest = requestStatus(store.state, request, TODAY).due;
  result = await send(store, rail.simulateEvent({ preset: 'full', referenceId: request.referenceId, due: rest, now: NOW }));
  assert.equal(result.status, 'applied');
  assert.equal(balance(store, 'sharma-traders'), 0);
  assert.equal(requestStatus(store.state, request, TODAY).status, 'paid');
  assert.equal(validateKhataState(store.state), store.state);
});

test('a failed or refunded payment is reversed; an unknown one is only recorded', async () => {
  const { store, newId } = setup();
  const start = balance(store, 'pooja-stores');
  const request = link(store, 'pooja-stores', newId);
  const paid = rail.simulateEvent({ preset: 'full', referenceId: request.referenceId, due: start, now: NOW });
  await send(store, paid);
  assert.equal(balance(store, 'pooja-stores'), 0);
  let result = await send(store, { ...paid, eventId: 'evt_FAILED0001', type: 'payment.failed' });
  assert.deepEqual([result.status, result.tier], ['applied', 'T1']);
  assert.equal(store.state.entries.find(e => e.id === result.record.entryId).type, 'reversal');
  assert.equal(balance(store, 'pooja-stores'), start);
  result = await send(store, { ...paid, eventId: 'evt_REFUND0001', type: 'refund.processed', utr: 'SIM000000000' });
  assert.equal(result.status, 'ignored');
  assert.equal(balance(store, 'pooja-stores'), start);
});

test('T3 attaches the UTR to a spoken payment; T4 suggests; T5 waits; the merchant accepts or ignores', async () => {
  const { store, newId } = setup();
  const request = link(store, 'pooja-stores', newId);
  store.commit({ requestId: 'spoken-1', entries: [{ id: 'spoken-1', type: 'payment_received', partyId: 'pooja-stores', amount: 100000, occurredOn: TODAY, createdAt: NOW.toISOString(), source: 'voice' }], expectedVersions: { 'pooja-stores': store.state.parties.find(p => p.id === 'pooja-stores').version } });
  const afterSpoken = balance(store, 'pooja-stores');
  let result = await send(store, rail.simulateEvent({ preset: 'unknown', amount: 100000, now: NOW, bytes: counter() }));
  assert.notEqual(result.tier, 'T3', 'without a reference, a spoken payment is not matched');
  result = await send(store, rail.simulateEvent({ preset: 'full', referenceId: request.referenceId, due: 100000, now: NOW }));
  assert.deepEqual([result.status, result.tier, result.record.entryId], ['attached', 'T3', 'spoken-1']);
  assert.equal(balance(store, 'pooja-stores'), afterSpoken, 'no second entry for the same money');
  assert.equal(requestStatus(store.state, request, TODAY).paid, 100000);

  const ramesh = balance(store, 'ramesh');
  result = await send(store, rail.simulateEvent({ preset: 'unknown', amount: ramesh, now: NOW }));
  assert.deepEqual([result.status, result.tier, result.record.partyId], ['suggested', 'T4', 'ramesh']);
  assert.equal(balance(store, 'ramesh'), ramesh, 'a suggestion is not applied');
  const unknown = await send(store, rail.simulateEvent({ preset: 'unknown', amount: 77700, now: NOW }));
  assert.deepEqual([unknown.status, unknown.tier], ['unmatched', 'T5']);
  assert.deepEqual(inbox(store.state).map(e => e.status).slice(0, 2), ['unmatched', 'suggested']);

  store.commit(acceptEvent(store.state, result.record.eventId, 'ramesh', { now: NOW }));
  assert.equal(balance(store, 'ramesh'), 0);
  assert.throws(() => acceptEvent(store.state, result.record.eventId, 'ramesh', { now: NOW }), /already handled/);
  store.commit(ignoreEvent(unknown.record.eventId));
  assert.deepEqual(inbox(store.state).filter(e => [result.record.eventId, unknown.record.eventId].includes(e.eventId)), []);
  assert.equal(store.state.paymentEvents.find(e => e.eventId === unknown.record.eventId).status, 'ignored');
  assert.equal(validateKhataState(store.state), store.state);
});

test('an unsigned or altered webhook is refused before matching', async () => {
  const { store, newId } = setup();
  const request = link(store, 'sharma-traders', newId);
  const event = rail.simulateEvent({ preset: 'full', referenceId: request.referenceId, due: request.amount, now: NOW });
  await assert.rejects(send(store, event, { secret: 'wrong' }), e => e instanceof KhataError && e.code === 'signature');
  await assert.rejects(send(store, event, { at: SECONDS - 600 }), e => e.code === 'signature');
  assert.equal(balance(store, 'sharma-traders'), request.amount);
  assert.equal(store.state.paymentEvents.length, 0);
});

test('saved events are checked: unique ids, real entries, known statuses', async () => {
  const { store, newId } = setup();
  const request = link(store, 'ramesh', newId);
  const result = await send(store, rail.simulateEvent({ preset: 'full', referenceId: request.referenceId, due: request.amount, now: NOW }));
  const record = store.state.paymentEvents[0];
  const event = (changes, id) => ({ requestId: id, events: [{ ...record, eventId: `evt_${id.toUpperCase()}`, ...changes }] });
  assert.throws(() => commitKhata(store.state, { requestId: 'again', events: [record] }), KhataError, 'duplicate event id');
  assert.throws(() => commitKhata(store.state, event({ status: 'settled' }, 'badstatus1')), KhataError);
  assert.throws(() => commitKhata(store.state, event({ status: 'applied', entryId: 'missing' }, 'noentry001')), KhataError);
  assert.throws(() => commitKhata(store.state, event({ provider: 'razorpay', status: 'unmatched', tier: 'T5', entryId: null, partyId: null }, 'provider01')), KhataError);
  assert.throws(() => commitKhata(store.state, { requestId: 'reopen', eventUpdates: [{ eventId: result.record.eventId, status: 'ignored' }] }), KhataError, 'an applied payment cannot be ignored');
  // Tampering with a saved event or request is caught when the khata is opened again.
  const broken = { ...store.state, paymentEvents: [{ ...record, amount: -5 }] };
  assert.throws(() => validateKhataState(broken), KhataError);
});

test('khatas saved before collections open with empty request and event lists', () => {
  const { storage, store } = setup();
  store.commit({ requestId: 'first', entries: [{ id: 'e1', type: 'expense', amount: 5000, occurredOn: TODAY, createdAt: NOW.toISOString(), source: 'manual', description: 'Chai' }] });
  const old = JSON.parse(storage.getItem(KHATA_KEY));
  delete old.paymentRequests; delete old.paymentEvents;
  storage.setItem(KHATA_KEY, JSON.stringify(old));
  const reopened = new LocalKhataStore(storage, () => NOW);
  reopened.load();
  assert.equal(reopened.error, null);
  assert.deepEqual([reopened.state.paymentRequests, reopened.state.paymentEvents], [[], []]);
});

test('voice: “QR banao” and “reminder bhejo” open the collect screen for a known customer only', () => {
  const { store } = setup();
  const flow = new KhataFlow({ store, now: () => NOW, newId: () => 'v1' });
  assert.deepEqual(flow.submit('Sharma ka QR banao'), { collect: 'sharma-traders', remind: false });
  assert.deepEqual(flow.submit('Ramesh ko reminder bhejo'), { collect: 'ramesh', remind: true });
  assert.match(flow.message, /send it yourself/);
  assert.deepEqual(flow.submit('ABC ka QR banao'), {});
  assert.match(flow.message, /for customers/);
  flow.submit('Gupta ji ko reminder bhejo');
  assert.match(flow.message, /not in your khata/);
  assert.equal(store.state.paymentRequests.length, 0, 'voice never creates a link or sends anything by itself');
});

test('only the mock rail loads; real rails are disabled stubs', () => {
  assert.equal(createRail().PROVIDER, 'mock');
  for (const provider of ['razorpay', 'cashfree', 'setu']) assert.throws(() => createRail(provider), e => e.status === 503 && /disabled/.test(e.message));
  assert.throws(() => createRail('paypal'), e => e.status === 400);
});
