import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalKhataStore, KHATA_KEY } from '../public/khata/khata-store.js';
import { seedKhata, DEMO_MERCHANT } from '../public/khata/khata-seed.js';
import { previewKhata, partyVersions, validateKhataState } from '../public/khata/khata-domain.js';
import { khataSummary, khataTotals, partyRows } from '../public/khata/summary.js';
import { dueLabel } from '../public/khata/khata-ui.js';

const NOW = new Date('2026-12-08T06:30:00Z'), DAY = '2026-12-08';
function memory() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
const sale = (id, partyId, amount) => ({ id, type: 'credit_sale', partyId, amount, occurredOn: DAY, createdAt: NOW.toISOString(), source: 'voice' });
const request = (state, id, entries) => ({ requestId: id, entries, expectedVersions: partyVersions(state, [...new Set(entries.map(e => e.partyId))]) });

test('seeded demo shop: totals, plan examples and order on the Khata home', () => {
  const s = seedKhata(NOW);
  assert.equal(s.merchant.isDemo, true);
  validateKhataState(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(khataTotals(s), { receivable: 4170000, payable: 3000000 });
  const balances = Object.fromEntries(s.parties.map(p => [p.id, p.balance / 100]));
  assert.deepEqual(balances, { 'sharma-traders': 32000, ramesh: 5200, 'pooja-stores': 4500, 'abc-distributors': -30000, 'raju-transport': 0 });
  // “Sharma Traders ko 15,000 ka maal udhaar diya” → ₹47,000 after, as in the plan.
  const preview = previewKhata(s, { requestId: 'demo', entries: [{ ...sale('demo-1', 'sharma-traders', 1500000), dueOn: '2026-12-23' }] });
  assert.equal(preview.parties[0].after, 4700000);
  const rows = partyRows(s, DAY);
  assert.deepEqual(rows.map(r => r.displayName), ['Sharma Traders', 'Ramesh', 'ABC Distributors', 'Pooja Stores', 'Raju Transport']);
  assert.deepEqual(rows.map(r => r.direction), ['lena', 'lena', 'dena', 'lena', 'clear']);
  assert.deepEqual(rows.slice(0, 3).map(r => dueLabel(r.nextDue)), ['Overdue · 10 days', 'Overdue · 6 days', 'Due in 5 days']);
  assert.equal(dueLabel(rows[3].nextDue), 'Due 23 Dec');
});

test('today’s numbers for Aaj Ka Hisaab come only from saved entries', () => {
  const summary = khataSummary(seedKhata(NOW), DAY);
  assert.deepEqual(summary.udhaarGiven, { amount: 850000, count: 1 });
  assert.deepEqual(summary.received, { amount: 400000, count: 1, byMethod: { upi: 400000 } });
  assert.deepEqual(summary.settled, { amount: 400000, count: 0 });
  assert.deepEqual(summary.expenses, { amount: 12000, count: 1 });
  assert.equal(summary.net, 388000);
  assert.equal(summary.cashInHand, -12000);
  assert.deepEqual(summary.overdue, { amount: 1700000, count: 2 });
  assert.deepEqual(summary.dueNext7, { amount: 1800000, count: 1 });
  assert.deepEqual([summary.receivable, summary.payable], [4170000, 3000000]);
});

test('the demo is not written until the first save, then reloads the same', () => {
  const db = memory(), store = new LocalKhataStore(db, () => NOW);
  store.load();
  assert.equal(db.values.size, 0);
  const next = store.commit(request(store.state, 'r1', [sale('e1', 'ramesh', 50000)]));
  assert.equal(next.parties.find(p => p.id === 'ramesh').balance, 570000);
  const again = new LocalKhataStore(db, () => new Date('2026-12-20T06:30:00Z'));
  assert.deepEqual(again.load(), next);
  assert.equal(store.commit(request(store.state, 'r1', [sale('e1', 'ramesh', 50000)])), store.state); // retry is a no-op
});

test('another tab’s save blocks a stale preview only when it touched the same party', () => {
  const db = memory(), a = new LocalKhataStore(db, () => NOW), b = new LocalKhataStore(db, () => NOW);
  a.load(); a.commit(request(a.state, 'first', [sale('e1', 'pooja-stores', 100)]));
  b.load();
  const stale = request(a.state, 'a2', [sale('a2', 'ramesh', 100)]);
  b.commit(request(b.state, 'b1', [sale('b1', 'sharma-traders', 100)]));
  a.commit(stale); // Ramesh was untouched, so A's preview still holds
  assert.ok(a.state.entries.some(e => e.id === 'b1') && a.state.entries.some(e => e.id === 'a2'));
  const preview = request(b.state, 'b2', [sale('b2', 'ramesh', 100)]);
  const ramesh = state => state.parties.find(p => p.id === 'ramesh').version;
  assert.throws(() => b.commit(preview), error => error.code === 'conflict' && ramesh(error.state) === ramesh(a.state) && ramesh(a.state) === preview.expectedVersions.ramesh + 1);
});

test('a preview built on unsaved demo data stops if another tab saved first', () => {
  const db = memory(), a = new LocalKhataStore(db, () => NOW), b = new LocalKhataStore(db, () => NOW);
  a.load(); b.load();
  b.commit(request(b.state, 'b1', [sale('b1', 'ramesh', 100)]));
  assert.throws(() => a.commit(request(a.state, 'a1', [sale('a1', 'pooja-stores', 100)])), error => error.code === 'conflict');
  assert.ok(a.state.entries.some(e => e.id === 'b1'));
});

test('a khata that cannot be opened is kept unchanged and saving pauses until reset', () => {
  const db = memory();
  db.setItem(KHATA_KEY, '{"schema":1');
  const store = new LocalKhataStore(db, () => NOW);
  store.load();
  assert.match(store.error, /could not be opened/);
  assert.throws(() => store.commit(request(store.state, 'r', [sale('e', 'ramesh', 100)])), error => error.code === 'blocked');
  assert.equal(db.getItem(KHATA_KEY), '{"schema":1');
  store.reset();
  assert.equal(store.error, null);
  assert.equal(JSON.parse(db.getItem(KHATA_KEY)).merchant.name, DEMO_MERCHANT.name);
});

test('full or blocked storage keeps the preview and saves nothing', () => {
  const db = memory(), store = new LocalKhataStore({ getItem: db.getItem, setItem() { throw Error('quota'); } }, () => NOW);
  store.load();
  const before = store.state;
  assert.throws(() => store.commit(request(before, 'r', [sale('e', 'ramesh', 100)])), error => error.code === 'storage' && /nothing was saved/.test(error.message));
  assert.equal(store.state, before);
  const blocked = new LocalKhataStore({ getItem() { throw Error('denied'); }, setItem() {} }, () => NOW);
  blocked.load();
  assert.ok(blocked.error);
});
