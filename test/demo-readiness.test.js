// Demo-readiness suite (QA pass, 9 December 2026): the stage commands end to end, the money maths to the paisa, and the
// failure modes a live demo can hit. Fictional demo data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceFlow } from '../public/workspace-voice.js';
import { seedState, validateDraft, splitEqual } from '../public/domain.js';
import { KhataFlow } from '../public/khata/khata-flow.js';
import { LocalKhataStore } from '../public/khata/khata-store.js';
import { validateKhataState, openAmounts } from '../public/khata/khata-domain.js';
import { DEMO_GSTIN, splitGst } from '../public/khata/gst.js';
import { khataAmounts } from '../public/khata/khata-parse.js';
import { parseDue } from '../public/khata/due-dates.js';
import * as rail from '../public/khata/mock-rail.js';
import { createPaymentRequest, receiveWebhook, requestStatus } from '../public/khata/reconcile.js';
import { validateRequest } from '../lib/groq.js';

const NOW = new Date('2026-12-08T06:30:00Z'), TODAY = '2026-12-08', SECONDS = Math.floor(NOW.getTime() / 1000);
function memory() { const values = new Map(); return { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) }; }
function shop({ gst = false } = {}) {
  const store = new LocalKhataStore(memory(), () => NOW); store.load();
  if (gst) store.commit({ requestId: 'gst-on', merchant: { gstin: DEMO_GSTIN } });
  let n = 0; const newId = () => `qa${++n}`;
  return { store, newId, flow: new KhataFlow({ store, now: () => NOW, newId }) };
}
const balance = (store, id) => store.state.parties.find(p => p.id === id).balance;
function personal(text) {
  const state = seedState();
  const flow = new WorkspaceFlow({ state, groups: state.groups, groupId: 'flat', contextGroup: true, requestId: 'qa', actors: new Map([['flat', 'you']]) });
  flow.submit(text);
  return flow;
}
async function deliver(store, event, at = SECONDS) {
  const signed = await rail.signEvent(event, rail.OFFLINE_DEMO_SECRET, at);
  const result = await receiveWebhook(store.state, signed.rawBody, signed.headers, { secret: rail.OFFLINE_DEMO_SECRET, now: NOW });
  if (result.save) store.commit(result.save);
  return result;
}

// ---- Suite A: voice parser and paise maths ----

test('A1 Business: realistic Hinglish transcripts preview the right entry, party and exact amount', () => {
  const cases = [
    ['Sharma Traders ko 15,000 ka maal udhaar diya', 'Udhaar diya', 'Sharma Traders', 1_500_000],
    ['Sharma ji ko 15 hazaar udhaar diya', 'Udhaar diya', 'Sharma Traders', 1_500_000], // “Sharma” is a saved alias
    ['Ramesh se 4.5k UPI jama', 'Jama', 'Ramesh', 450_000],
    ['Ramesh se 4.5 hazaar UPI jama', 'Jama', 'Ramesh', 450_000],
    ['Ramesh se 4,500 UPI pe aaye', 'Jama', 'Ramesh', 450_000],
    ['Ramesh se dedh hazaar aaye', 'Jama', 'Ramesh', 150_000],
    ['umm Sharma traders ko pandrah hazaar ka maal udhaar', 'Udhaar diya', 'Sharma Traders', 1_500_000], // filler word
    ['accha Ramesh se 500 aaye', 'Jama', 'Ramesh', 50_000],
    ['Sharma Traders ko 15,000.50 ka maal udhaar diya', 'Udhaar diya', 'Sharma Traders', 1_500_050],
    ['Transport wale ko 1,200 cash diya', 'Expense', 'Raju Transport', 120_000],
    ['120 ka chai kharcha', 'Expense', null, 12_000],
    ['Distributor ko 25,000 settle karna hai', 'Payout queued', 'ABC Distributors', 2_500_000],
  ];
  for (const [text, label, party, amount] of cases) {
    const { flow } = shop();
    assert.deepEqual(flow.submit(text), { preview: true }, `${text}: ${flow.message}`);
    assert.deepEqual([flow.preview.label, flow.preview.party, flow.preview.amount], [label, party, amount], text);
  }
});

test('A2 Business GST: added, included and inter-state amounts split to the paisa', () => {
  const cases = [
    ['Pooja Stores ko 8500 ka maal udhaar diya plus 18% GST', 1_003_000, '18% added · taxable ₹8,500 · CGST ₹765 + SGST ₹765'],
    ['Sharma Traders ko 11,800 ka maal udhaar diya 18% GST milake', 1_180_000, '18% included · taxable ₹10,000 · CGST ₹900 + SGST ₹900'],
    ['Sharma Traders ko 5,000 udhaar GST 5% alag IGST', 525_000, '5% added · taxable ₹5,000 · IGST ₹250'],
    ['Sharma Traders ko 999 ka maal udhaar diya 5% GST milake', 99_900, '5% included · taxable ₹951.43 · CGST ₹23.78 + SGST ₹23.79'],
  ];
  for (const [text, amount, gst] of cases) {
    const { flow } = shop({ gst: true });
    assert.deepEqual(flow.submit(text), { preview: true }, text);
    assert.deepEqual([flow.preview.amount, flow.preview.gst], [amount, gst], text);
  }
  // Every amount from ₹0.01 to ₹100 and every slab: the parts always add back exactly.
  for (const rateBp of [0, 500, 1800, 4000]) for (let amount = 1; amount <= 10_000; amount += 7) for (const inclusive of [true, false]) for (const interState of [true, false]) {
    const s = splitGst({ amount, rateBp, inclusive, interState }), tax = s.cgst + s.sgst + s.igst;
    assert.equal(s.taxable + tax, s.total);
    if (inclusive) assert.equal(s.total, amount);
    assert.ok(interState ? s.cgst === 0 && s.sgst === 0 : s.igst === 0 && Math.abs(s.cgst - s.sgst) <= 1);
  }
});

test('A3 Personal: uneven, percentage, tip and Hinglish splits reconcile to the exact paisa', () => {
  const cases = [
    ['I paid 1250 for dinner, split equally between Priya, Rahul Sharma and me', 125_000, { priya: 41_666, 'rahul-s': 41_666, you: 41_668 }],
    ['Rahul Sharma paid 1000 for dinner plus 10% tip. Priya owes 600 and Rahul Sharma owes 400', 110_000, { priya: 66_000, 'rahul-s': 44_000 }],
    ['Maine 150 rupaye chai ke liye diye. Rahul Sharma aur me ke beech barabar baanto.', 15_000, { 'rahul-s': 7_500, you: 7_500 }],
    ['Split 850 for Uber, I paid, Priya owes 500 and Rahul Sharma owes the rest', 85_000, { priya: 50_000, 'rahul-s': 35_000 }],
    ['Priya paid 1000 for groceries, Priya 33.33%, Rahul Sharma 33.33% and me the rest', 100_000, { priya: 33_330, 'rahul-s': 33_330, you: 33_340 }],
    ['Rahul Sharma paid 4.5k for dinner, split equally between Rahul Sharma and Priya', 450_000, { 'rahul-s': 225_000, priya: 225_000 }],
    ['I paid 100 for snacks split equally between everyone', 10_000, { you: 2_500, 'rahul-s': 2_500, priya: 2_500, 'rahul-r': 2_500 }],
  ];
  for (const [text, amount, expected] of cases) {
    const flow = personal(text);
    assert.equal(flow.phase, 'preview', `${text}: ${flow.message} ${flow.detail}`);
    assert.equal(flow.draft.amount, amount, text);
    const shares = validateDraft(flow.draft, flow.groups);
    assert.deepEqual(Object.fromEntries(shares.map(s => [s.memberId, s.amount])), expected, text);
    assert.equal(shares.reduce((sum, s) => sum + s.amount, 0), amount, text);
  }
});

test('A4 equal splits: every total and group size adds back exactly; the payer absorbs the leftover paise', () => {
  // ₹1,250 three ways is ₹416.66 + ₹416.66 + ₹416.68 (payer). This is the app's saved-data rule: existing equal
  // expenses re-validate against it, so it must not change.
  for (let amount = 1; amount <= 5_000; amount += 13) for (let size = 1; size <= 6; size++) {
    const ids = Array.from({ length: size }, (_, i) => `m${i}`), payer = `m${size - 1}`, shares = splitEqual(amount, ids, payer);
    assert.equal(shares.reduce((sum, s) => sum + s.amount, 0), amount);
    for (const s of shares) assert.equal(s.amount, Math.floor(amount / size) + (s.memberId === payer ? amount % size : 0));
  }
});

test('A5 amounts and dates: decimals with a multiplier are money, real dates stay dates', () => {
  const amounts = text => khataAmounts(text).map(a => a.paise);
  assert.deepEqual(amounts('Ramesh se 4.5k UPI jama'), [450_000]);
  assert.deepEqual(amounts('Ramesh se 2.5 lakh aaye'), [25_000_000]);
  assert.deepEqual(amounts('Ramesh se ₹99.50 aaye'), [9_950]);
  assert.deepEqual(amounts('Ramesh se rs 4.50 aaye'), [450]);
  assert.equal(parseDue('Ramesh se 4.5 hazaar aaye'), null);
  assert.equal(parseDue('Sharma Traders ko 15,000 udhaar, 10.12 ko due').phraseText, '10.12');
  assert.deepEqual(amounts('Sharma Traders ko 15,000 udhaar 10.12.2026 ko due'), [1_500_000]);
  // A bare “4.5” has no multiplier and could be a date: nothing is guessed, so the app asks for the amount.
  assert.deepEqual(amounts('Ramesh se 4.5 aaye'), []);
});

// ---- Suite B: ledger and settlement ----

test('B1 stage path: udhaar by voice → pay link → signed webhook → settled, balances exact, khata valid', async () => {
  const { store, flow, newId } = shop();
  const start = balance(store, 'sharma-traders');
  flow.submit('Sharma Traders ko 15,000 ka maal udhaar diya');
  const action = flow.confirm(true); assert.equal(action.save, true);
  store.commit(action.request); flow.saved();
  assert.equal(balance(store, 'sharma-traders'), start + 1_500_000);
  // “Sharma ka QR banao” only opens Collect; the link is created by a tap.
  assert.deepEqual(flow.submit('Sharma ka QR banao'), { collect: 'sharma-traders', remind: false });
  assert.equal(store.state.paymentRequests.length, 0);
  const { paymentRequest, save } = createPaymentRequest(store.state, 'sharma-traders', { now: NOW, newId });
  store.commit(save);
  assert.equal(paymentRequest.amount, start + 1_500_000);
  assert.equal(requestStatus(store.state, paymentRequest, TODAY).status, 'open');
  const result = await deliver(store, rail.simulateEvent({ preset: 'full', referenceId: paymentRequest.referenceId, due: paymentRequest.amount, now: NOW }));
  assert.deepEqual([result.status, result.tier], ['applied', 'T1']);
  assert.equal(requestStatus(store.state, paymentRequest, TODAY).status, 'paid');
  assert.equal(balance(store, 'sharma-traders'), 0);
  const open = openAmounts(store.state);
  for (const id of paymentRequest.entryIds) assert.equal(open.get(id), 0);
  assert.equal(validateKhataState(store.state), store.state);
});

test('B2 double tap and retries: the same save applies once; a saved flow cannot save again', () => {
  const { store, flow } = shop();
  const start = balance(store, 'ramesh');
  flow.submit('Ramesh se 4,500 UPI pe aaye');
  const action = flow.confirm(true);
  store.commit(action.request);
  const raw = store.raw;
  store.commit(action.request); // a second tap or a retry of the same request
  assert.equal(store.raw, raw);
  assert.equal(balance(store, 'ramesh'), start - 450_000);
  flow.saved();
  assert.notEqual(flow.confirm(true).save, true, 'nothing left to save after the first save');
  assert.ok(balance(store, 'ramesh') >= 0);
});

test('B3 payouts: voice queues, never approves; the balance moves only after approval', () => {
  const { store, flow } = shop();
  const start = balance(store, 'abc-distributors');
  flow.submit('Distributor ko 25,000 settle karna hai');
  assert.equal(flow.preview.payout, true);
  const action = flow.confirm(true); store.commit(action.request); flow.saved();
  assert.equal(balance(store, 'abc-distributors'), start, 'queued, not paid');
  for (const words of ['approve payout', 'payout manzoor karo']) {
    assert.deepEqual(flow.submit(words), { refused: 'approve' });
  }
  assert.equal(balance(store, 'abc-distributors'), start);
  assert.ok(store.state.payouts.every(p => p.status !== 'sent' && p.status !== 'success'));
});

// ---- Suite C: edge cases and failure modes ----

test('C1 empty or blank voice input changes nothing in either mode', () => {
  for (const text of ['', '   ', '\n']) {
    const { store, flow } = shop();
    const raw = store.raw;
    assert.deepEqual(flow.submit(text), {});
    assert.equal(flow.preview, null);
    assert.equal(store.raw, raw);
    const state = seedState(), p = new WorkspaceFlow({ state, groups: state.groups, groupId: 'flat', requestId: 'qa', actors: new Map() });
    assert.deepEqual(p.submit(text), {});
    assert.equal(p.ledger.expenses.length, state.expenses.length);
  }
});

test('C2 unknown customer or person: the app asks, never guesses or saves', () => {
  const { store, flow } = shop();
  const raw = store.raw;
  assert.deepEqual(flow.submit('Mohan ko 500 udhaar diya'), { question: true });
  assert.match(flow.message, /Mohan is not in your khata yet/u);
  assert.equal(store.raw, raw);
  // Two Rahuls in Flatmates: “Rahul” alone is a question, not a pick.
  const rahul = personal('Rahul paid 900 for dinner split equally between Rahul and Priya');
  assert.equal(rahul.session.field, 'payer');
  // “3 people” names nobody, so the app asks instead of inventing participants.
  const three = personal('Split 1,250 equally among 3 people');
  assert.notEqual(three.phase, 'preview');
  assert.throws(() => validateDraft(three.draft, three.groups));
});

test('C3 webhook replay and a reused UTR never settle twice', async () => {
  const { store, newId } = shop();
  const { paymentRequest, save } = createPaymentRequest(store.state, 'ramesh', { now: NOW, newId });
  store.commit(save);
  const event = rail.simulateEvent({ preset: 'partial', referenceId: paymentRequest.referenceId, due: paymentRequest.amount, now: NOW });
  assert.equal((await deliver(store, event)).status, 'applied');
  const after = balance(store, 'ramesh'), raw = store.raw, entries = store.state.entries.length;
  for (let i = 0; i < 3; i++) assert.equal((await deliver(store, event)).status, 'repeat');
  assert.equal(store.raw, raw, 'an exact replay is not even saved');
  // The same UTR under a new event id is kept as a “duplicate” record for the audit trail; no money moves.
  assert.equal((await deliver(store, { ...event, eventId: 'evt_REPLAYEDUTR0001' })).status, 'duplicate');
  assert.equal(store.state.entries.length, entries);
  assert.equal(balance(store, 'ramesh'), after);
});

test('C4 malformed or forged payloads are refused before anything is matched', async () => {
  const { store, newId } = shop();
  const { paymentRequest, save } = createPaymentRequest(store.state, 'ramesh', { now: NOW, newId });
  store.commit(save);
  const raw = store.raw;
  const event = rail.simulateEvent({ preset: 'full', referenceId: paymentRequest.referenceId, due: paymentRequest.amount, now: NOW });
  const signed = await rail.signEvent(event, rail.OFFLINE_DEMO_SECRET, SECONDS);
  const refuse = (body, headers, options = {}) => assert.rejects(receiveWebhook(store.state, body, headers, { secret: rail.OFFLINE_DEMO_SECRET, now: NOW, ...options }));
  await refuse(signed.rawBody.replace(String(event.amountPaise), String(event.amountPaise * 10)), signed.headers); // tampered amount
  await refuse(signed.rawBody, {}); // no signature
  await refuse(signed.rawBody, signed.headers, { secret: 'not-the-secret' });
  await refuse('{not json', signed.headers);
  const stale = await rail.signEvent(event, rail.OFFLINE_DEMO_SECRET, SECONDS - 3600);
  await refuse(stale.rawBody, stale.headers); // an hour-old signature
  assert.equal(store.raw, raw);
  // The AI endpoint refuses bodies it does not understand.
  for (const body of [null, {}, { mode: 'nope', transcript: 'x' }, { transcript: 'x'.repeat(5000) }, { transcript: 42 }]) assert.throws(() => validateRequest(body));
});

test('C5 switching modes during an open draft is blocked until the draft is finished or cancelled', () => {
  const state = seedState();
  const flow = new WorkspaceFlow({ state, groups: state.groups, groupId: 'flat', contextGroup: true, requestId: 'qa', actors: new Map([['flat', 'you']]) });
  flow.submit('I paid 300 for chai, split equally between Priya and me');
  assert.equal(flow.phase, 'preview');
  const result = flow.submit('business mode');
  assert.equal(result.navigate, undefined, 'no mode switch while a draft is open');
  assert.equal(flow.draft.amount, 30_000, 'the draft is kept');
  const idle = new WorkspaceFlow({ state, groups: state.groups, groupId: 'flat', requestId: 'qa2', actors: new Map() });
  assert.deepEqual(idle.submit('business mode'), { navigate: 'mode', mode: 'khata' });
});

// ---- Suite D: the stage script (docs/DEMO_SCRIPT.md), word for word, with the rule parser only (no AI) ----

test('D1 Personal stage script: new group, then “the rest” and tip splits, exact to the paisa', async () => {
  const { commitGroup } = await import('../public/domain.js');
  let state = seedState();
  const create = new WorkspaceFlow({ state, groups: state.groups, groupId: 'flat', requestId: 'stage', actors: new Map() });
  create.submit('Create a group called Weekend trip with Priya, Rahul, Amit and Neha');
  assert.equal(create.phase, 'preview', create.detail);
  assert.deepEqual(create.operation.memberNames, ['Priya', 'Rahul', 'Amit', 'Neha']);
  const action = create.submit('confirm group');
  assert.equal(action.saveWorkspace, true);
  state = commitGroup(state, action.operation);
  const group = state.groups.at(-1), id = name => group.members.find(m => m.name === name).id;
  const say = text => {
    const flow = new WorkspaceFlow({ state, groups: state.groups, groupId: group.id, contextGroup: true, requestId: `stage-${text.length}`, actors: new Map([[group.id, id('Priya')]]) });
    flow.submit(text);
    assert.equal(flow.phase, 'preview', `${text}: ${flow.message} ${flow.detail}`);
    return Object.fromEntries(validateDraft(flow.draft, flow.groups).map(s => [group.members.find(m => m.id === s.memberId).name, s.amount]));
  };
  assert.deepEqual(say('Split 850 for Uber, I paid, Amit owes 500 and Neha owes the rest'), { Amit: 50_000, Neha: 35_000 });
  assert.deepEqual(say('I paid 1000 for dinner plus 10% tip. Amit owes 600 and Neha owes 400.'), { Amit: 66_000, Neha: 44_000 });
});

test('D2 Business stage script: GST udhaar, QR, payout queued, spoken approval refused', () => {
  const { store, flow } = shop({ gst: true });
  assert.deepEqual(flow.submit('Sharma Traders ko 15,000 ka maal udhaar diya plus 18% GST'), { preview: true });
  assert.deepEqual([flow.preview.amount, flow.preview.gst], [1_770_000, '18% added · taxable ₹15,000 · CGST ₹1,350 + SGST ₹1,350']);
  const sale = flow.confirm(true); store.commit(sale.request); flow.saved();
  assert.deepEqual(flow.submit('Sharma ka QR banao'), { collect: 'sharma-traders', remind: false });
  assert.deepEqual(flow.submit('Distributor ko 25,000 settle karna hai'), { preview: true });
  assert.equal(flow.preview.payout, true);
  const payout = flow.confirm(true); store.commit(payout.request); flow.saved();
  assert.deepEqual(flow.submit('approve'), { refused: 'approve' });
  assert.equal(validateKhataState(store.state), store.state);
});

// ---- Suite E: settlement-safety regressions from the QA audit (each one moved money twice or wrongly before) ----

async function linked(partyId) {
  const s = shop();
  const { paymentRequest, save } = createPaymentRequest(s.store.state, partyId, { now: NOW, newId: s.newId });
  s.store.commit(save);
  return { ...s, link: paymentRequest };
}
const pay = (store, link, extra = {}) => deliver(store, { ...rail.simulateEvent({ preset: 'full', referenceId: link.referenceId, due: link.amount, now: NOW }), ...extra });

test('E1 a paid link never settles again: a second payment (new event, new UTR or none) waits for the merchant', async () => {
  const { store, link } = await linked('pooja-stores');
  assert.equal((await pay(store, link)).status, 'applied');
  assert.equal(balance(store, 'pooja-stores'), 0);
  for (const extra of [{}, { utr: null }]) {
    const second = await pay(store, link, extra);
    assert.deepEqual([second.status, second.tier], ['unmatched', 'T5']);
    assert.equal(balance(store, 'pooja-stores'), 0, 'no silent advance');
  }
  assert.equal(validateKhataState(store.state), store.state);
});

test('E2 two links for the same udhaar: paying both settles once; the extra goes to Unidentified receipts', async () => {
  const { store, newId, link: first } = await linked('sharma-traders');
  store.commit({ requestId: 'qa-sale', entries: [{ id: 'qa-sale', type: 'credit_sale', partyId: 'sharma-traders', amount: 50_000, occurredOn: TODAY, createdAt: NOW.toISOString(), source: 'manual' }], expectedVersions: { 'sharma-traders': store.state.parties.find(p => p.id === 'sharma-traders').version } });
  const { paymentRequest: second, save } = createPaymentRequest(store.state, 'sharma-traders', { now: NOW, newId });
  store.commit(save);
  assert.notEqual(second.referenceId, first.referenceId);
  assert.equal((await pay(store, first)).status, 'applied');
  assert.equal((await pay(store, second)).status, 'unmatched');
  assert.equal(balance(store, 'sharma-traders'), 50_000, 'only the new udhaar is still owed; nothing became an advance');
});

test('E3 refunds and failures reverse only a full, matching payment', async () => {
  const { store, link } = await linked('pooja-stores');
  const paid = rail.simulateEvent({ preset: 'full', referenceId: link.referenceId, due: link.amount, now: NOW });
  await deliver(store, paid);
  assert.equal((await deliver(store, { ...paid, eventId: 'evt_PARTREFUND01', type: 'refund.processed', amountPaise: 100 })).status, 'ignored');
  assert.equal(balance(store, 'pooja-stores'), 0, 'a ₹1 refund does not undo ₹4,500');
  assert.equal((await deliver(store, { ...paid, eventId: 'evt_FULLREFUND01', type: 'refund.processed' })).status, 'applied');
  assert.equal(balance(store, 'pooja-stores'), 450_000);
});

test('E4 a UPI link payment never hides inside a spoken cash payment', async () => {
  const { store, flow, link } = await linked('pooja-stores');
  flow.submit('Pooja se 1000 cash aaye');
  const cash = flow.confirm(true); store.commit(cash.request); flow.saved();
  const upi = await pay(store, link, { amountPaise: 100_000 });
  assert.deepEqual([upi.status, upi.tier], ['applied', 'T1']);
  assert.equal(balance(store, 'pooja-stores'), 250_000, 'both ₹1,000 payments are counted');
});

test('E5 voice after a link payment asks before counting the same UPI money again, even hours later', async () => {
  const { store, link } = await linked('pooja-stores');
  await pay(store, link, { amountPaise: 100_000 });
  const later = new Date(NOW.getTime() + 3 * 60 * 60 * 1000);
  const flow = new KhataFlow({ store, now: () => later, newId: () => 'later' });
  assert.deepEqual(flow.submit('Pooja se 1000 UPI se aaye'), { question: true });
  assert.equal(flow.question.field, 'repeat');
  assert.match(flow.message, /already came in by UPI on a payment link/u);
  assert.deepEqual(flow.submit('Pooja se 1000 cash aaye'), { preview: true }, 'cash is a different payment');
});

test('E6 payouts never stack past what the vendor is owed; one advance payout is shown as such', () => {
  const { store, flow } = shop();
  flow.submit('Distributor ko 30,000 settle karna hai');
  const first = flow.confirm(true); store.commit(first.request); flow.saved();
  for (const words of ['Distributor ko 25,000 settle karna hai', 'ABC ko 1 dena hai']) {
    assert.deepEqual(flow.submit(words), { question: true }, words);
    assert.match(flow.message, /already waiting for approval/u);
    flow.submit('cancel');
  }
  assert.equal(store.state.payouts.filter(p => p.partyId === 'abc-distributors').length, 1);
  assert.deepEqual(flow.submit('Raju ko 1,200 bhej do'), { preview: true }, 'nothing owed yet: one advance is allowed');
  assert.equal(flow.preview.advance, '₹1,200');
});

test('E7 AutoPay: one payment entry is one debit, and a notice cannot predate its mandate', async () => {
  const { createMandate, authorizeMandate, noticeDebit, debitResult } = await import('../public/khata/mandates.js');
  const { commitKhata } = await import('../public/khata/khata-domain.js');
  const { seedKhata } = await import('../public/khata/khata-seed.js');
  let n = 0; const newId = () => `m${++n}`, bytes = k => Uint8Array.from({ length: k }, (_, i) => (n * 31 + i * 7) % 256);
  const { mandate, save } = createMandate(seedKhata(NOW), 'sharma-traders', { amount: 800_000, dayOfMonth: 10, now: NOW, newId, bytes });
  let state = commitKhata(seedKhata(NOW), save);
  const of = s => s.mandates.find(m => m.id === mandate.id);
  state = commitKhata(state, authorizeMandate(of(state), NOW));
  state = commitKhata(state, noticeDebit(state, of(state), { now: NOW, newId, bytes }).save);
  state = commitKhata(state, debitResult(state, of(state), { outcome: 'success', now: new Date('2026-12-10T04:30:00Z'), bytes }));
  const paid = of(state).debits[0];
  assert.equal(paid.status, 'success');
  const tamper = change => { const copy = JSON.parse(JSON.stringify(state)); change(copy.mandates.find(m => m.id === mandate.id)); return copy; };
  // A second month's debit claiming the first month's payment entry.
  assert.throws(() => validateKhataState(tamper(m => m.debits.push({ ...paid, id: 'qa-d2', dueOn: '2027-01-10', notifiedAt: '2027-01-08T06:30:00.000Z', closedAt: '2027-01-10T04:30:00.000Z' }))));
  // A notice dated before the AutoPay existed.
  assert.throws(() => validateKhataState(tamper(m => { m.debits[0].notifiedAt = '2026-12-01T00:00:00.000Z'; })));
  assert.equal(validateKhataState(JSON.parse(JSON.stringify(state))).mandates.length, state.mandates.length);
});
