import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalKhataStore, KHATA_KEY } from '../public/khata/khata-store.js';
import { KhataFlow, batchSettle } from '../public/khata/khata-flow.js';
import { commitKhata, validateKhataState, KhataError, DAILY_PAYOUT_CAP } from '../public/khata/khata-domain.js';
import { approvalProblem, approvePayouts, cancelPayout, markProcessing, dueLines, queuePayouts, matchPayoutEvent, receivePayoutWebhook, addPayee } from '../public/khata/payouts.js';
import { createPayoutRail, payoutEvent, registerBeneficiary, signEvent, OFFLINE_DEMO_SECRET } from '../public/khata/mock-rail.js';
import { PinStore, PIN_KEY, pinProblem } from '../public/khata/pin.js';

const NOW = new Date('2026-12-08T06:30:00Z');
const later = minutes => new Date(NOW.getTime() + minutes * 60_000);
function memory() { const values = new Map(); return { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k), values }; }
function setup() {
  const storage = memory(), store = new LocalKhataStore(storage, () => NOW);
  store.load();
  let n = 0;
  const newId = () => `t${++n}`;
  return { storage, store, newId, flow: new KhataFlow({ store, now: () => NOW, newId }) };
}
const balance = (store, id) => store.state.parties.find(p => p.id === id).balance;
const payout = (store, id) => store.state.payouts.find(p => p.id === id);
// Voice queues the plan's payout: ₹25,000 to ABC Distributors (owed ₹30,000).
function queueByVoice({ flow, store }) {
  assert.deepEqual(flow.submit('Distributor ko 25,000 settle karna hai'), { preview: true });
  const action = flow.confirm(true);
  assert.equal(action.save, true);
  store.commit(action.request);
  flow.saved();
  return store.state.payouts.at(-1);
}
async function deliver(store, event, at = NOW) {
  const signed = await signEvent(event, OFFLINE_DEMO_SECRET, Math.floor(at.getTime() / 1000));
  const result = await receivePayoutWebhook(store.state, signed.rawBody, signed.headers, { secret: OFFLINE_DEMO_SECRET, now: at });
  if (result.save) store.commit(result.save);
  return result;
}
// Approve (PIN already checked), hand to the rail, then deliver the rail's answer.
async function pay(store, ids, newId, { fail = false, rail = createPayoutRail() } = {}) {
  store.commit(approvePayouts(store.state, ids, { now: NOW, newId }));
  const results = [];
  for (const id of ids) {
    const p = payout(store, id), sent = rail.createPayout({ payoutId: id, amount: p.amount, mode: p.mode, beneficiaryRef: 'ben_mock_x', fail: fail && id === ids[0] });
    store.commit(markProcessing(id, sent.providerPayoutId));
    results.push(await deliver(store, payoutEvent({ payout: sent, now: NOW })));
  }
  return results;
}

test('voice queues a payout with the saved payee, and can never approve one', () => {
  const { flow, store } = setup();
  assert.deepEqual(flow.submit('Distributor ko 25,000 settle karna hai'), { preview: true });
  assert.equal(flow.preview.payee, 'A/c ••4321 · DEMO0000001 · IMPS (saved details)');
  // A spoken approval during the preview is refused and does not confirm it.
  for (const words of ['approve payout', 'haan approve karo', 'ABC ka payout manzoor karo', 'पेमेंट मंज़ूर करो']) {
    assert.deepEqual(flow.submit(words), { refused: 'approve' }, words);
    assert.match(flow.message, /Voice can’t approve or send money/);
    assert.equal(flow.phase, 'preview', 'the draft is kept');
    assert.equal(flow.canInterpret(words), false, 'never sent to the AI either');
  }
  const action = flow.confirm(true);
  assert.deepEqual(Object.keys(action.request).sort(), ['entries', 'expectedVersions', 'newParties', 'payouts', 'requestId']);
  assert.equal(action.request.payouts[0].source, 'voice');
  store.commit(action.request);
  assert.equal(store.state.payouts.at(-1).status, 'pending_approval');
  assert.equal(balance(store, 'abc-distributors'), -3000000, 'queueing changes no balance');
  flow.saved();
  assert.deepEqual(flow.submit('approve payout'), { refused: 'approve' });
  assert.equal(store.state.payouts.at(-1).status, 'pending_approval');
  // A payout to a vendor with no saved details says so.
  flow.submit('Raju ko 1,200 bhej do');
  assert.match(flow.preview.payee, /ra\*\*\*\*@okmock · UPI/);
  flow.submit('cancel');
  flow.submit('Naveen ko 2000 dena hai');
  flow.choose(flow.choices.find(c => /New vendor/.test(c.label)).value);
  assert.match(flow.preview.payee, /No saved bank or UPI details/);
});

test('voice and webhooks can never add or change bank details', () => {
  const { store, newId } = setup();
  const beneficiary = registerBeneficiary({ kind: 'bank', account: '0012 3456 7890', ifsc: 'demo0000002' });
  assert.equal(beneficiary.label, 'A/c ••7890 · DEMO0000002');
  assert.match(beneficiary.ref, /^ben_mock_[A-Z0-9]{16}$/);
  const request = addPayee(store.state, 'raju-transport', beneficiary, { now: NOW, newId });
  for (const source of ['voice', 'webhook', 'simulation']) {
    assert.throws(() => commitKhata(store.state, { ...request, requestId: `p-${source}`, payees: [{ ...request.payees[0], source }] }), e => e.code === 'payee-source', source);
  }
  assert.throws(() => commitKhata(store.state, { ...request, payees: [{ ...request.payees[0], label: 'A/c 001234567890 · DEMO0000002' }] }), KhataError, 'only a masked label is stored');
  assert.throws(() => commitKhata(store.state, { ...request, payees: [{ ...request.payees[0], partyId: 'ramesh' }] }), e => e.code === 'party');
  store.commit(request);
  assert.equal(JSON.stringify(store.state).includes('001234567890'), false);
  assert.equal(registerBeneficiary({ kind: 'upi', vpa: 'raju.transport@okmock' }).label, 'ra******@okmock');
  assert.throws(() => registerBeneficiary({ kind: 'bank', account: '12', ifsc: 'DEMO0000002' }), /6–18 digits/);
  assert.throws(() => registerBeneficiary({ kind: 'bank', account: '123456', ifsc: 'DEMO000002' }), /IFSC/);
  assert.throws(() => registerBeneficiary({ kind: 'upi', vpa: 'not a vpa' }), /UPI ID/);
});

test('approved → processing → processed saves a payment entry and settles the vendor’s dues', async () => {
  const setupResult = setup(), { store, newId } = setupResult;
  const queued = queueByVoice(setupResult);
  assert.equal(approvalProblem(store.state, queued, NOW), null);
  const [result] = await pay(store, [queued.id], newId);
  assert.equal(result.status, 'processed');
  const done = payout(store, queued.id);
  assert.deepEqual([done.status, done.mode, done.payeeLabel], ['processed', 'imps', 'A/c ••4321 · DEMO0000001']);
  const entry = store.state.entries.find(e => e.id === done.entryId);
  assert.deepEqual([entry.type, entry.amount, entry.method, entry.utr, entry.source], ['payment_made', 2500000, 'bank', done.utr, 'simulation']);
  assert.equal(balance(store, 'abc-distributors'), -500000, 'Dena ₹30,000 → ₹5,000');
  assert.equal(validateKhataState(store.state), store.state);
});

test('a retry can’t pay twice: the rail, the webhook and the approval are all idempotent', async () => {
  const setupResult = setup(), { store, newId } = setupResult;
  const queued = queueByVoice(setupResult), rail = createPayoutRail();
  store.commit(approvePayouts(store.state, [queued.id], { now: NOW, newId }));
  // The approval cannot be repeated, by a second tap or a replayed save.
  assert.throws(() => approvePayouts(store.state, [queued.id], { now: NOW, newId }), /Already handled/);
  assert.throws(() => commitKhata(store.state, { requestId: 'again', payoutUpdates: [{ payoutId: queued.id, status: 'approved', mode: 'imps', payeeId: 'payee-abc', payeeLabel: 'A/c ••4321 · DEMO0000001', approvedAt: NOW.toISOString() }] }), e => e.code === 'payout-state');
  // A timeout, then the same payout sent again: the rail returns the payout it already has.
  const first = rail.createPayout({ payoutId: queued.id, amount: queued.amount, mode: 'imps', beneficiaryRef: 'ben_mock_abc4321demo' });
  const retry = rail.createPayout({ payoutId: queued.id, amount: queued.amount, mode: 'imps', beneficiaryRef: 'ben_mock_abc4321demo' });
  assert.deepEqual([first.created, retry.created, retry.providerPayoutId, rail.size], [true, false, first.providerPayoutId, 1]);
  store.commit(markProcessing(queued.id, first.providerPayoutId));
  const event = payoutEvent({ payout: first, now: NOW });
  assert.equal((await deliver(store, event)).status, 'processed');
  const saved = store.raw, after = balance(store, 'abc-distributors');
  // The same notice again, and a second notice with another UTR: nothing more is paid or saved.
  assert.equal((await deliver(store, event)).status, 'repeat');
  assert.equal((await deliver(store, payoutEvent({ payout: first, now: later(1) }), later(1))).status, 'repeat');
  assert.equal(store.raw, saved);
  assert.equal(balance(store, 'abc-distributors'), after);
  assert.equal(store.state.entries.filter(e => e.type === 'payment_made' && e.utr?.startsWith('SIM')).length, 1);
  // Replaying the exact save does nothing either.
  const replay = matchPayoutEvent({ ...store.state, payouts: store.state.payouts.map(p => p.id === queued.id ? { ...p, status: 'processing' } : p) }, { ...event, amount: event.amountPaise }, { now: NOW });
  assert.equal(replay.status, 'processed');
  assert.equal(commitKhata(store.state, replay.save), store.state);
});

test('a failed payout leaves the ledger unchanged; a reversed one is undone', async () => {
  const setupResult = setup(), { store, newId } = setupResult;
  const queued = queueByVoice(setupResult);
  const before = { entries: JSON.stringify(store.state.entries), allocations: JSON.stringify(store.state.allocations), parties: JSON.stringify(store.state.parties) };
  const [result] = await pay(store, [queued.id], newId, { fail: true });
  assert.equal(result.status, 'failed');
  const failed = payout(store, queued.id);
  assert.deepEqual([failed.status, failed.failureReason, failed.entryId], ['failed', 'Beneficiary bank declined (simulated)', undefined]);
  assert.deepEqual({ entries: JSON.stringify(store.state.entries), allocations: JSON.stringify(store.state.allocations), parties: JSON.stringify(store.state.parties) }, before);
  // A late “processed” for a failed payout is ignored, and the failed amount does not use up today's limit.
  assert.equal(matchPayoutEvent(store.state, { type: 'payout.processed', payoutId: queued.id, amount: queued.amount, utr: 'SIM123456789', occurredAt: NOW.toISOString() }, { now: NOW }).status, 'ignored');
  assert.equal(validateKhataState(store.state), store.state);

  // Paid, then reversed by the bank: a reversal entry puts the dues back.
  const again = queuePayouts(store.state, [{ partyId: 'abc-distributors', amount: 2500000 }], { now: NOW, newId });
  store.commit(again);
  const id = again.payouts[0].id;
  await pay(store, [id], newId);
  assert.equal(balance(store, 'abc-distributors'), -500000);
  const paid = payout(store, id);
  // Undoing the payout's payment by hand is refused; only the bank's notice can.
  assert.throws(() => commitKhata(store.state, { requestId: 'undo', entries: [{ id: 'undo-1', type: 'reversal', reversesId: paid.entryId, partyId: paid.partyId, amount: paid.amount, occurredOn: '2026-12-08', createdAt: NOW.toISOString(), source: 'manual' }], expectedVersions: { 'abc-distributors': store.state.parties.find(p => p.id === 'abc-distributors').version } }), e => e.code === 'reversal');
  const reversed = await deliver(store, payoutEvent({ payout: { payoutId: id, amount: paid.amount }, type: 'payout.reversed', utr: paid.utr, now: later(5) }), later(5));
  assert.equal(reversed.status, 'reversed');
  assert.equal(balance(store, 'abc-distributors'), -3000000);
  assert.equal(store.state.entries.find(e => e.id === paid.entryId).status, 'void');
  assert.equal(validateKhataState(store.state), store.state);
});

test('approval rules: saved details, the 24-hour wait, the UPI limit, the daily cap, no skipped steps', () => {
  const { store, newId } = setup();
  const q = (partyId, amount) => { const request = queuePayouts(store.state, [{ partyId, amount }], { now: NOW, newId }); store.commit(request); return request.payouts[0].id; };
  // UPI payee (Raju): ₹1 lakh at most.
  const big = q('raju-transport', 10_000_100);
  assert.match(approvalProblem(store.state, payout(store, big), NOW), /UPI payouts are up to ₹1,00,000/);
  // New details wait 24 hours, in the approval check and in the khata itself.
  store.commit(addPayee(store.state, 'raju-transport', registerBeneficiary({ kind: 'bank', account: '123456789', ifsc: 'DEMO0000003' }), { now: NOW, newId }));
  const fresh = q('raju-transport', 50_000);
  assert.match(approvalProblem(store.state, payout(store, fresh), later(60)), /24-hour safety wait/);
  assert.throws(() => commitKhata(store.state, { requestId: 'early', payoutUpdates: [{ payoutId: fresh, status: 'approved', mode: 'imps', payeeId: store.state.payees.at(-1).id, payeeLabel: store.state.payees.at(-1).label, approvedAt: later(60).toISOString() }] }), e => e.code === 'cooloff');
  // Replaced details can't be used for approval.
  assert.throws(() => commitKhata(store.state, { requestId: 'old', payoutUpdates: [{ payoutId: fresh, status: 'approved', mode: 'upi', payeeId: 'payee-raju', payeeLabel: 'ra****@okmock', approvedAt: later(60 * 25).toISOString() }] }), /replaced/);
  assert.equal(approvalProblem(store.state, payout(store, fresh), later(60 * 25)), null);
  // Statuses never skip ahead or go back.
  assert.throws(() => commitKhata(store.state, { requestId: 'skip', payoutUpdates: [{ payoutId: fresh, status: 'processing', providerPayoutId: 'mpo_x' }] }), /not been approved/);
  store.commit(cancelPayout(fresh, NOW));
  assert.equal(commitKhata(store.state, cancelPayout(fresh, NOW)), store.state, 'the same cancel again is a no-op');
  assert.throws(() => commitKhata(store.state, { ...cancelPayout(fresh, NOW), requestId: 'cancel-again' }), /already cancelled/);
  // The daily cap (₹2,00,000) counts everything approved today.
  const lines = [q('abc-distributors', 15_000_000), q('abc-distributors', 6_000_000)];
  assert.throws(() => approvePayouts(store.state, lines, { now: NOW, newId }), e => e.code === 'cap' && /₹2,00,000/.test(e.message));
  store.commit(approvePayouts(store.state, [lines[0]], { now: NOW, newId }));
  assert.throws(() => commitKhata(store.state, { requestId: 'over', payoutUpdates: [{ payoutId: lines[1], status: 'approved', mode: 'imps', payeeId: 'payee-abc', payeeLabel: 'A/c ••4321 · DEMO0000001', approvedAt: NOW.toISOString() }] }), e => e.code === 'cap');
  assert.equal(DAILY_PAYOUT_CAP, 20_000_000);
  assert.equal(validateKhataState(store.state), store.state);
});

test('batch settle: one PIN approval covers every line, and a failed line doesn’t stop the others', async () => {
  const { store, newId, flow } = setup();
  assert.deepEqual(batchSettle('Aaj saare distributors ko settle karo', store.state.parties), { roleTag: 'distributor' });
  assert.deepEqual(batchSettle('Saare vendors ko payment kar do', store.state.parties), { roleTag: null });
  assert.equal(batchSettle('Ramesh ka sab payment aa gaya', store.state.parties), null);
  assert.equal(batchSettle('saare distributors ko 5000 settle karo', store.state.parties), null);
  assert.deepEqual(flow.submit('Aaj saare distributors ko settle karo'), { payouts: { roleTag: 'distributor' } });
  assert.equal(store.state.payouts.length, 0, 'voice only opens the list; nothing is queued');
  store.commit({ requestId: 'raju-due', entries: [{ id: 'raju-due', type: 'purchase_credit', partyId: 'raju-transport', amount: 240000, occurredOn: '2026-12-08', createdAt: NOW.toISOString(), source: 'manual' }], expectedVersions: { 'raju-transport': store.state.parties.find(p => p.id === 'raju-transport').version } });
  assert.deepEqual(dueLines(store.state, { roleTag: 'distributor' }).map(l => [l.partyId, l.amount]), [['abc-distributors', 3000000]]);
  const lines = dueLines(store.state);
  assert.deepEqual(lines.map(l => [l.partyId, l.amount]), [['abc-distributors', 3000000], ['raju-transport', 240000]]);
  const request = queuePayouts(store.state, lines, { now: NOW, newId });
  store.commit(request);
  assert.deepEqual(dueLines(store.state), [], 'queued dues are not offered again');
  const ids = request.payouts.map(p => p.id);
  const results = await pay(store, ids, newId, { fail: true });
  assert.deepEqual(results.map(r => r.status), ['failed', 'processed']);
  const [first, second] = ids.map(id => payout(store, id));
  assert.equal(first.batchId, second.batchId);
  assert.deepEqual([balance(store, 'abc-distributors'), balance(store, 'raju-transport')], [-3000000, 0]);
  assert.throws(() => approvePayouts(store.state, ['a', 'b', 'c', 'd', 'e', 'f'], { now: NOW, newId }), /1–5 payouts/);
});

test('app PIN: stored only as a salted hash, wrong tries counted, locked after five', async () => {
  const storage = memory();
  let clock = NOW.getTime();
  const pins = new PinStore(storage, () => clock);
  assert.equal(pins.isSet, false);
  await assert.rejects(pins.verify('2580'), e => e.code === 'pin-unset');
  for (const weak of ['1111', '1234', '987654', '12a4', '123']) assert.ok(pinProblem(weak), weak);
  assert.equal(pinProblem('2580'), null);
  await assert.rejects(pins.set('2580', '2581'), /different/);
  await pins.set('2580', '2580');
  await assert.rejects(pins.set('3690', '3690'), /already set/);
  // Only the salted hash and counters are stored. (A substring check flaked: random hex can contain "2580".)
  const record = JSON.parse(storage.getItem(PIN_KEY));
  assert.deepEqual(Object.keys(record).sort(), ['failures', 'hash', 'iterations', 'lockedUntil', 'salt']);
  assert.match(record.hash, /^[0-9a-f]{64}$/u);
  assert.equal(Object.values(record).some(value => String(value) === '2580'), false);
  assert.equal(await pins.verify('2580'), true);
  for (let left = 4; left >= 1; left--) await assert.rejects(pins.verify('0000'), new RegExp(`${left} tr(?:y|ies) left`));
  await assert.rejects(pins.verify('0000'), e => e.code === 'pin-locked');
  // The lock survives a reload, and even the right PIN waits it out.
  await assert.rejects(new PinStore(storage, () => clock).verify('2580'), e => e.code === 'pin-locked');
  clock += 5 * 60_000 + 1;
  assert.equal(await new PinStore(storage, () => clock).verify('2580'), true);
});

test('older khatas gain payout details: the demo shop its vendors’, others none', () => {
  const { storage, store } = setup();
  store.commit({ requestId: 'first', entries: [{ id: 'e1', type: 'expense', amount: 5000, occurredOn: '2026-12-08', createdAt: NOW.toISOString(), source: 'manual', description: 'Chai' }] });
  const old = JSON.parse(storage.getItem(KHATA_KEY));
  delete old.payees;
  storage.setItem(KHATA_KEY, JSON.stringify(old));
  const reopened = new LocalKhataStore(storage, () => NOW);
  reopened.load();
  assert.equal(reopened.error, null);
  assert.deepEqual(reopened.state.payees.map(p => [p.partyId, p.label]), [['abc-distributors', 'A/c ••4321 · DEMO0000001'], ['raju-transport', 'ra****@okmock']]);
  storage.setItem(KHATA_KEY, JSON.stringify({ ...old, merchant: { ...old.merchant, isDemo: false } }));
  reopened.load();
  assert.deepEqual(reopened.state.payees, []);
});
