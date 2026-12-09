import test from 'node:test';
import assert from 'node:assert/strict';
import { commitKhata, previewKhata, validateKhataState, emptyKhata, partyVersions, openAmounts, outstanding, sideOf, isDebt, KhataError } from '../public/khata/khata-domain.js';

const MERCHANT = { id: 'test-shop', name: 'Test Shop', isDemo: true };
const PARTIES = [
  { id: 'c1', displayName: 'Asha Stores', kind: 'customer' },
  { id: 'c2', displayName: 'Bala', kind: 'customer' },
  { id: 'v1', displayName: 'Chopra Wholesale', kind: 'vendor', roleTags: ['distributor'] },
  { id: 'b1', displayName: 'Dev Traders', kind: 'both' },
];
const code = (fn, expected) => assert.throws(fn, error => error instanceof KhataError && error.code === expected);
const fresh = () => commitKhata(emptyKhata(MERCHANT), { requestId: 'parties', newParties: PARTIES });
let counter = 0;
function add(state, draft, extra = {}) {
  const entry = { id: `e${++counter}`, occurredOn: '2026-12-01', createdAt: '2026-12-01T05:00:00.000Z', source: 'manual', partyId: null, ...draft };
  const ids = [entry.partyId].filter(Boolean);
  return commitKhata(state, { requestId: `r${counter}`, entries: [entry], expectedVersions: partyVersions(state, ids), ...extra });
}
const last = state => state.entries.at(-1);
const byId = (state, id) => state.entries.find(e => e.id === id);
const party = (state, id) => state.parties.find(p => p.id === id);
const rupees = n => n * 100;

test('each entry type moves the balance the planned way (positive = they owe you)', () => {
  let s = fresh();
  s = add(s, { type: 'credit_sale', partyId: 'c1', amount: rupees(1000) });
  assert.equal(last(s).effect, rupees(1000)); assert.equal(last(s).status, 'open'); assert.equal(last(s).balanceAfter, rupees(1000));
  s = add(s, { type: 'payment_received', partyId: 'c1', amount: rupees(400), method: 'upi' });
  assert.equal(last(s).effect, -rupees(400)); assert.equal(last(s).status, 'posted');
  s = add(s, { type: 'purchase_credit', partyId: 'v1', amount: rupees(2000) });
  assert.equal(party(s, 'v1').balance, -rupees(2000));
  s = add(s, { type: 'payment_made', partyId: 'v1', amount: rupees(500), method: 'bank' });
  assert.equal(party(s, 'v1').balance, -rupees(1500));
  s = add(s, { type: 'expense', amount: rupees(120), method: 'cash', description: 'Chai-paani' });
  assert.equal(last(s).effect, 0); assert.equal(last(s).balanceAfter, null);
  assert.equal(party(s, 'c1').balance, rupees(600));
  validateKhataState(JSON.parse(JSON.stringify(s)));
});

test('payments settle the oldest due date first; undated udhaar is due from its own day', () => {
  let s = fresh();
  s = add(s, { id: 'late', type: 'credit_sale', partyId: 'c1', amount: rupees(300), occurredOn: '2026-11-01', dueOn: '2026-12-20' });
  s = add(s, { id: 'soon', type: 'credit_sale', partyId: 'c1', amount: rupees(200), occurredOn: '2026-11-10', dueOn: '2026-11-25' });
  s = add(s, { id: 'undated', type: 'credit_sale', partyId: 'c1', amount: rupees(100), occurredOn: '2026-11-30' });
  s = add(s, { id: 'pay', type: 'payment_received', partyId: 'c1', amount: rupees(250) });
  assert.deepEqual(s.allocations, [{ paymentId: 'pay', targetId: 'soon', amount: rupees(200) }, { paymentId: 'pay', targetId: 'undated', amount: rupees(50) }]);
  assert.equal(byId(s, 'soon').status, 'settled'); assert.equal(byId(s, 'soon').settledOn, '2026-12-01');
  assert.equal(byId(s, 'undated').status, 'partially_settled');
  assert.equal(byId(s, 'late').status, 'open');
  assert.equal(outstanding(s, 'c1', 'receivable'), rupees(350));
});

test('a payment tied to particular udhaar settles that first', () => {
  let s = fresh();
  s = add(s, { id: 'old', type: 'credit_sale', partyId: 'c1', amount: rupees(500), dueOn: '2026-12-02' });
  s = add(s, { id: 'new', type: 'credit_sale', partyId: 'c1', amount: rupees(500), dueOn: '2026-12-30' });
  s = add(s, { id: 'pay', type: 'payment_received', partyId: 'c1', amount: rupees(700), targets: ['new'] });
  assert.equal(byId(s, 'new').status, 'settled');
  assert.equal(byId(s, 'old').status, 'partially_settled');
  code(() => add(s, { type: 'payment_received', partyId: 'c2', amount: 100, targets: ['old'] }), 'targets');
});

test('overpayment becomes an advance that later udhaar uses up', () => {
  let s = fresh();
  s = add(s, { id: 'sale', type: 'credit_sale', partyId: 'c2', amount: rupees(300) });
  s = add(s, { id: 'pay', type: 'payment_received', partyId: 'c2', amount: rupees(500), occurredOn: '2026-12-02' });
  assert.equal(party(s, 'c2').balance, -rupees(200)); // the shop now owes Bala ₹200 (Dena hai)
  const preview = previewKhata(s, { requestId: 'p', entries: [{ id: 'sale2', type: 'credit_sale', partyId: 'c2', amount: rupees(150), occurredOn: '2026-12-03', createdAt: '2026-12-03T05:00:00.000Z', source: 'voice' }] });
  assert.equal(preview.entries[0].status, 'settled');
  assert.deepEqual(preview.parties, [{ id: 'c2', displayName: 'Bala', before: -rupees(200), after: -rupees(50) }]);
  s = add(s, { id: 'sale2', type: 'credit_sale', partyId: 'c2', amount: rupees(150), occurredOn: '2026-12-03' });
  assert.equal(byId(s, 'sale2').status, 'settled'); assert.equal(byId(s, 'sale2').settledOn, '2026-12-03');
  assert.deepEqual(s.allocations.filter(a => a.paymentId === 'pay'), [{ paymentId: 'pay', targetId: 'sale', amount: rupees(300) }, { paymentId: 'pay', targetId: 'sale2', amount: rupees(150) }]);
});

test('“purana hisaab clear”: payment plus a ₹700 discount settles Ramesh’s ₹5,200', () => {
  let s = fresh();
  s = add(s, { id: 's1', type: 'credit_sale', partyId: 'c1', amount: rupees(3000), dueOn: '2026-12-05' });
  s = add(s, { id: 's2', type: 'credit_sale', partyId: 'c1', amount: rupees(2200) });
  const at = { occurredOn: '2026-12-08', createdAt: '2026-12-08T05:00:00.000Z', source: 'voice', partyId: 'c1' };
  s = commitKhata(s, { requestId: 'clear', expectedVersions: partyVersions(s, ['c1']), entries: [
    { ...at, id: 'pay', type: 'payment_received', amount: rupees(4500), method: 'upi' },
    { ...at, id: 'disc', type: 'adjustment', side: 'receivable', amount: rupees(700), description: 'Discount' },
  ] });
  assert.equal(party(s, 'c1').balance, 0);
  assert.deepEqual([byId(s, 's1').status, byId(s, 's2').status], ['settled', 'settled']);
  code(() => add(s, { type: 'adjustment', side: 'receivable', partyId: 'c1', amount: 1 }), 'adjustment-over');
});

test('vendors work the same way on the payable side', () => {
  let s = fresh();
  s = add(s, { id: 'bill', type: 'purchase_credit', partyId: 'v1', amount: rupees(40000), dueOn: '2026-12-10' });
  s = add(s, { id: 'paid', type: 'payment_made', partyId: 'v1', amount: rupees(10000), method: 'bank' });
  assert.equal(byId(s, 'bill').status, 'partially_settled');
  assert.equal(outstanding(s, 'v1', 'payable'), rupees(30000));
  assert.equal(party(s, 'v1').balance, -rupees(30000));
  // A party that is both can have udhaar on each side; each payment settles only its own side.
  s = add(s, { id: 'sold', type: 'credit_sale', partyId: 'b1', amount: rupees(100) });
  s = add(s, { id: 'bought', type: 'purchase_credit', partyId: 'b1', amount: rupees(80) });
  s = add(s, { id: 'in', type: 'payment_received', partyId: 'b1', amount: rupees(100) });
  assert.deepEqual([byId(s, 'sold').status, byId(s, 'bought').status, party(s, 'b1').balance], ['settled', 'open', -rupees(80)]);
});

test('a reversal voids the original, undoes its settlements and leaves history in place', () => {
  let s = fresh();
  s = add(s, { id: 's1', type: 'credit_sale', partyId: 'c1', amount: rupees(100), dueOn: '2026-12-02' });
  s = add(s, { id: 's2', type: 'credit_sale', partyId: 'c1', amount: rupees(100), dueOn: '2026-12-03' });
  s = add(s, { id: 'p1', type: 'payment_received', partyId: 'c1', amount: rupees(100) });
  s = add(s, { id: 'p2', type: 'payment_received', partyId: 'c1', amount: rupees(100) });
  s = add(s, { id: 'undo', type: 'reversal', partyId: 'c1', amount: rupees(100), reversesId: 'p1', occurredOn: '2026-12-04' });
  assert.equal(byId(s, 'p1').status, 'void');
  assert.equal(last(s).effect, rupees(100));
  assert.equal(party(s, 'c1').balance, rupees(100));
  assert.deepEqual([byId(s, 's1').status, byId(s, 's2').status], ['open', 'settled']);
  assert.equal(s.entries.length, 5); // nothing deleted
  // Reversing a sale frees its payment, which then settles other udhaar.
  s = add(s, { id: 'undo2', type: 'reversal', partyId: 'c1', amount: rupees(100), reversesId: 's2' });
  assert.deepEqual([byId(s, 's1').status, byId(s, 's2').status], ['settled', 'void']);
  assert.equal(party(s, 'c1').balance, 0);
  code(() => add(s, { type: 'reversal', partyId: 'c1', amount: rupees(100), reversesId: 's2' }), 'reversal');
  code(() => add(s, { type: 'reversal', partyId: 'c1', amount: rupees(100), reversesId: 'undo' }), 'reversal');
  code(() => add(s, { type: 'reversal', partyId: 'c1', amount: rupees(99), reversesId: 's1' }), 'reversal');
  validateKhataState(JSON.parse(JSON.stringify(s)));
});

test('a sale with a discount on it is reversed only after the discount', () => {
  let s = fresh();
  s = add(s, { id: 's', type: 'credit_sale', partyId: 'c1', amount: rupees(100) });
  s = add(s, { id: 'd', type: 'adjustment', side: 'receivable', partyId: 'c1', amount: rupees(10) });
  code(() => add(s, { type: 'reversal', partyId: 'c1', amount: rupees(100), reversesId: 's' }), 'reversal');
  s = add(s, { type: 'reversal', partyId: 'c1', amount: rupees(10), reversesId: 'd' });
  s = add(s, { type: 'reversal', partyId: 'c1', amount: rupees(100), reversesId: 's' });
  assert.equal(party(s, 'c1').balance, 0);
});

test('saves are idempotent, check versions and can add a new customer with the entry', () => {
  let s = fresh();
  const request = { requestId: 'once', newParties: [{ id: 'n1', displayName: 'Sharma Traders', kind: 'customer', aliases: ['Sharma'] }],
    entries: [{ id: 'x1', type: 'credit_sale', partyId: 'n1', amount: rupees(15000), occurredOn: '2026-12-08', createdAt: '2026-12-08T05:00:00.000Z', source: 'voice', dueOn: '2026-12-23', item: 'maal' }] };
  const once = commitKhata(s, request);
  assert.equal(commitKhata(once, request), once);
  assert.equal(party(once, 'n1').balance, rupees(15000));
  code(() => commitKhata(once, { requestId: 'twice', newParties: [{ id: 'n2', displayName: 'sharma traders', kind: 'customer' }] }), 'party-exists');
  s = add(once, { type: 'credit_sale', partyId: 'c1', amount: 100 });
  assert.equal(party(s, 'c1').version, 2);
  // A payment that lands after the preview changes the version, so the old preview cannot save.
  code(() => commitKhata(s, { requestId: 'stale', expectedVersions: { c1: 1 }, entries: [{ id: 'x2', type: 'credit_sale', partyId: 'c1', amount: 100, occurredOn: '2026-12-08', createdAt: '2026-12-08T05:00:00.000Z', source: 'voice' }] }), 'conflict');
});

test('entries are checked before anything is saved', () => {
  const s = fresh();
  code(() => add(s, { type: 'credit_sale', partyId: 'v1', amount: 100 }), 'party');
  code(() => add(s, { type: 'purchase_credit', partyId: 'c1', amount: 100 }), 'party');
  code(() => add(s, { type: 'credit_sale', partyId: 'nobody', amount: 100 }), 'party');
  code(() => add(s, { type: 'credit_sale', partyId: 'c1', amount: 0 }), 'amount');
  code(() => add(s, { type: 'credit_sale', partyId: 'c1', amount: 1_000_000_001 }), 'amount');
  code(() => add(s, { type: 'credit_sale', partyId: 'c1', amount: 100, dueOn: '2026-11-30' }), 'due');
  code(() => add(s, { type: 'payment_received', partyId: 'c1', amount: 100, dueOn: '2026-12-30' }), 'due');
  code(() => add(s, { type: 'adjustment', partyId: 'c1', amount: 100 }), 'invalid');
  code(() => add(s, { type: 'adjustment', side: 'receivable', partyId: 'c1', amount: 100 }), 'adjustment-over');
  const paid = add(s, { type: 'payment_received', partyId: 'c1', amount: 100, utr: 'SIM482100001' });
  code(() => add(paid, { type: 'payment_received', partyId: 'c1', amount: 100, utr: 'SIM482100001' }), 'duplicate-utr');
});

test('saved khata is rejected when anything no longer matches its entries', () => {
  let s = fresh();
  s = add(s, { id: 'a', type: 'credit_sale', partyId: 'c1', amount: rupees(100) });
  s = add(s, { id: 'b', type: 'payment_received', partyId: 'c1', amount: rupees(40) });
  const copy = () => JSON.parse(JSON.stringify(s));
  validateKhataState(copy());
  const tampered = [
    x => { x.parties[0].balance += 1; },
    x => { x.allocations[0].amount += 1; },
    x => { x.entries[0].status = 'settled'; },
    x => { x.entries[0].amount = rupees(200); },
    x => { x.entries[1].note = 'extra'; },
    x => { x.parties[0].displayName = ' Asha Stores'; },
    x => { x.schema = 2; },
    x => { x.extra = true; },
  ];
  for (const change of tampered) { const x = copy(); change(x); assert.throws(() => validateKhataState(x)); }
});

// ---- Randomised: balances always equal the sum of entries, and settlements never exceed amounts.
function mulberry32(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function checkInvariants(state) {
  const entries = new Map(state.entries.map(e => [e.id, e]));
  for (const p of state.parties) {
    assert.equal(p.balance, state.entries.filter(e => e.partyId === p.id).reduce((sum, e) => sum + e.effect, 0), 'balance = sum of effects');
  }
  const toTarget = new Map(), fromSource = new Map();
  for (const a of state.allocations) {
    const source = entries.get(a.paymentId), target = entries.get(a.targetId);
    assert.ok(a.amount > 0 && source && target && source.status !== 'void' && target.status !== 'void');
    assert.ok(isDebt(target) && source.partyId === target.partyId && sideOf(source) === sideOf(target), 'settles the same party and side');
    toTarget.set(target.id, (toTarget.get(target.id) ?? 0) + a.amount);
    fromSource.set(source.id, (fromSource.get(source.id) ?? 0) + a.amount);
  }
  for (const [id, sum] of toTarget) assert.ok(sum <= entries.get(id).amount, 'never more than the udhaar');
  for (const [id, sum] of fromSource) assert.ok(sum <= entries.get(id).amount, 'never more than the payment');
  const reversed = new Set(state.entries.filter(e => e.type === 'reversal').map(e => e.reversesId));
  for (const e of state.entries) {
    assert.equal(e.status === 'void', reversed.has(e.id), 'void exactly when reversed');
    if (isDebt(e) && e.status !== 'void') {
      const paid = toTarget.get(e.id) ?? 0;
      assert.equal(e.status, paid === 0 ? 'open' : paid < e.amount ? 'partially_settled' : 'settled');
    }
  }
  // A side never has both open udhaar and unapplied money for the same party.
  const open = openAmounts(state);
  for (const p of state.parties) for (const side of ['receivable', 'payable']) {
    const owed = state.entries.some(e => e.partyId === p.id && isDebt(e) && sideOf(e) === side && open.get(e.id) > 0);
    const spare = state.entries.some(e => e.partyId === p.id && !isDebt(e) && e.type !== 'expense' && e.type !== 'reversal' && sideOf(e) === side && e.status !== 'void' && e.amount > (fromSource.get(e.id) ?? 0));
    assert.ok(!(owed && spare), 'advances are used before udhaar stays open');
  }
}

test('randomised ledgers: balances equal the sum of entries and settlements never exceed amounts', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const random = mulberry32(seed), pick = list => list[Math.floor(random() * list.length)], int = (a, b) => a + Math.floor(random() * (b - a + 1));
    let s = fresh(), n = 0;
    const save = entries => {
      const ids = [...new Set(entries.map(e => e.partyId).filter(Boolean))];
      s = commitKhata(s, { requestId: `rand-${seed}-${n}`, expectedVersions: partyVersions(s, ids), entries });
    };
    for (let step = 0; step < 70; step++) {
      const day = `2026-${String(int(1, 12)).padStart(2, '0')}-${String(int(1, 28)).padStart(2, '0')}`;
      const base = { id: `x${seed}-${++n}`, occurredOn: day, createdAt: `${day}T05:00:00.000Z`, source: pick(['voice', 'manual', 'webhook']) };
      const customer = pick(['c1', 'c2', 'b1']), vendor = pick(['v1', 'b1']), amount = int(1, 500_000);
      const kind = pick(['sale', 'sale', 'purchase', 'received', 'received', 'made', 'discount', 'expense', 'reverse', 'clear']);
      try {
        if (kind === 'sale') save([{ ...base, type: 'credit_sale', partyId: customer, amount, ...(random() < 0.6 ? { dueOn: `2027-01-${String(int(1, 28)).padStart(2, '0')}` } : {}) }]);
        if (kind === 'purchase') save([{ ...base, type: 'purchase_credit', partyId: vendor, amount, ...(random() < 0.5 ? { dueOn: `2027-02-${String(int(1, 28)).padStart(2, '0')}` } : {}) }]);
        if (kind === 'received' || kind === 'made') {
          const partyId = kind === 'received' ? customer : vendor, side = kind === 'received' ? 'receivable' : 'payable';
          const debts = s.entries.filter(e => e.partyId === partyId && isDebt(e) && sideOf(e) === side && e.status !== 'void');
          const targets = debts.length && random() < 0.3 ? [...new Set([pick(debts).id, pick(debts).id])] : undefined;
          const exact = outstanding(s, partyId, side);
          save([{ ...base, type: kind === 'received' ? 'payment_received' : 'payment_made', partyId, amount: random() < 0.25 && exact > 0 ? exact : amount, method: pick(['cash', 'upi', 'bank']), ...(targets ? { targets } : {}) }]);
        }
        if (kind === 'discount') {
          const side = pick(['receivable', 'payable']), partyId = side === 'receivable' ? customer : vendor, owed = outstanding(s, partyId, side);
          if (owed > 0) save([{ ...base, type: 'adjustment', side, partyId, amount: int(1, owed) }]);
        }
        if (kind === 'expense') save([{ ...base, type: 'expense', partyId: random() < 0.5 ? vendor : null, amount, method: 'cash' }]);
        if (kind === 'clear') {
          // Payment short of what is owed, with the gap written off in the same save.
          const owed = outstanding(s, customer, 'receivable');
          if (owed > 1) { const paid = int(1, owed - 1); save([{ ...base, type: 'payment_received', partyId: customer, amount: paid }, { ...base, id: `${base.id}-d`, type: 'adjustment', side: 'receivable', partyId: customer, amount: owed - paid }]); }
        }
        if (kind === 'reverse') {
          const candidates = s.entries.filter(e => e.type !== 'reversal' && e.status !== 'void');
          if (candidates.length) { const original = pick(candidates); save([{ ...base, type: 'reversal', partyId: original.partyId, amount: original.amount, reversesId: original.id }]); }
        }
      } catch (error) {
        // The only refusal expected here: reversing udhaar that still has a discount on it.
        assert.ok(error instanceof KhataError && error.code === 'reversal' && error.message.includes('discount'), error.message);
      }
      checkInvariants(s);
    }
    validateKhataState(JSON.parse(JSON.stringify(s)));
  }
});
