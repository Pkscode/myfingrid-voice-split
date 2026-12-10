import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planReceipt, shareReceipt, toPaise, chargeScope, guessTag, autoPeople, receiptMatches, normalizeReceipt, ReceiptError } from '../public/receipt-split.js';
import { seedState, commitDraft, validateState, canonicalJson } from '../public/domain.js';

// Fictional bill and people only.
const P = ['a', 'b', 'c'];
const drinksA = { a: { alcohol: true, diet: 'nonveg' }, b: { alcohol: false, diet: 'nonveg' }, c: { alcohol: false, diet: 'veg' } };
const sum = shares => shares.reduce((total, share) => total + share.amount, 0);
const byId = shares => Object.fromEntries(shares.map(share => [share.memberId, share.amount]));

test('money is read as text into paise; tax scopes and starting tags come from the line name', () => {
  assert.equal(toPaise('1,702'), 170200);
  assert.equal(toPaise('₹ 99.5'), 9950);
  assert.equal(toPaise('Rs. 12.05'), 1205);
  assert.equal(toPaise('-15'), -1500);
  for (const bad of ['', '1.234', 'abc', '1e3', '12.3.4']) assert.equal(toPaise(bad), null, bad);
  assert.equal(chargeScope('VAT 20%'), 'ALCOHOL');
  assert.equal(chargeScope('CGST @2.5%'), 'FOOD');
  assert.equal(chargeScope('SGST'), 'FOOD');
  assert.equal(chargeScope('Service charge 5%'), 'ALL');
  assert.equal(guessTag('2 x Kingfisher Pint'), 'ALCOHOL');
  assert.equal(guessTag('Virgin Mojito'), 'VEG');
  assert.equal(guessTag('Chicken Tikka'), 'NON_VEG');
  assert.equal(guessTag('Paneer Tikka'), 'VEG');
  assert.equal(guessTag('Service Charge'), 'SHARED_TAX_CHARGE');
  assert.deepEqual(autoPeople('ALCOHOL', P, drinksA), ['a']);
  assert.deepEqual(autoPeople('NON_VEG', P, drinksA), ['a', 'b']);
  assert.deepEqual(autoPeople('VEG', P, drinksA), P);
  assert.deepEqual(autoPeople('NON_VEG', P, {}), P, 'non-veg is the default diet');
  assert.deepEqual(autoPeople('ALCOHOL', P, {}), [], 'nobody drinks by default');
});

test('items go to who had them; VAT follows drinks, service follows everything; the total is exact', () => {
  const plan = planReceipt({
    people: P, preferences: drinksA, payerId: 'a', printedTotal: 81000,
    items: [{ id: '1', name: 'Beer', amount: 40000, tag: 'ALCOHOL' }, { id: '2', name: 'Dal', amount: 30000, tag: 'VEG' }],
    charges: [{ id: '3', name: 'VAT', amount: 4000, scope: 'ALCOHOL' }, { id: '4', name: 'Service', amount: 7000, scope: 'ALL' }],
  });
  // a: beer 400 + dal 100 + VAT 40 + service 70×500/700 = 50 → 590; b and c: dal 100 + service 10 → 110.
  assert.deepEqual(byId(plan.shares), { a: 59000, b: 11000, c: 11000 });
  assert.equal(plan.gap, 0);
  assert.deepEqual(plan.draft.split, { method: 'exact', entries: [{ memberId: 'a', amount: 59000 }, { memberId: 'b', amount: 11000 }, { memberId: 'c', amount: 11000 }] });
  assert.equal(plan.draft.amount, 81000);
  assert.deepEqual(plan.draft.receipt.items[0], { name: 'Beer', amount: 40000, tag: 'ALCOHOL', people: ['a'] });
});

test('GST is shared by food subtotals and leftover paise follow the split engine’s rule', () => {
  const plan = planReceipt({
    people: P, preferences: drinksA, payerId: 'b',
    items: [{ id: '1', name: 'Chicken', amount: 45000, tag: 'NON_VEG' }, { id: '2', name: 'Naan', amount: 10000, tag: 'VEG' }, { id: '3', name: 'Wine', amount: 50000, tag: 'ALCOHOL' }],
    charges: [{ id: '4', name: 'CGST', amount: 1375, scope: 'FOOD' }, { id: '5', name: 'SGST', amount: 1375, scope: 'FOOD' }],
  });
  assert.equal(sum(plan.shares), 107750);
  assert.equal(plan.total, 107750, 'no printed total means the lines are the total');
  // Chicken: a and b (c is veg). Naan: 3333 each, the spare paisa to payer b. Wine (a only) is outside GST's base.
  // Food subtotals a 25833, b 25834, c 3333: each ₹13.75 GST line gives a 646, b 646, c 83 (largest remainders a, b).
  assert.deepEqual(byId(plan.shares), { a: 22500 + 3333 + 50000 + 646 * 2, b: 22500 + 3334 + 646 * 2, c: 3333 + 83 * 2 });
});

test('a drink with no drinkers asks who had it; picking people overrides the rule', () => {
  const asked = planReceipt({ people: P, payerId: 'a', items: [{ id: '1', name: 'Beer', amount: 30000, tag: 'ALCOHOL' }, { id: '2', name: 'Fries', amount: 15000, tag: 'VEG' }] });
  assert.deepEqual(asked.questions, [{ id: '1', name: 'Beer', tag: 'ALCOHOL' }]);
  assert.equal(asked.draft, null);
  assert.equal(asked.shares, null);
  const picked = planReceipt({ people: P, payerId: 'a', items: [{ id: '1', name: 'Beer', amount: 30000, tag: 'ALCOHOL', people: ['b', 'c'] }, { id: '2', name: 'Fries', amount: 15000, tag: 'VEG' }] });
  assert.deepEqual(byId(picked.shares), { a: 5000, b: 20000, c: 20000 });
  // Someone picked who then leaves the meal is dropped from that item.
  const left = planReceipt({ people: ['a', 'b'], payerId: 'a', items: [{ id: '1', name: 'Beer', amount: 30000, tag: 'ALCOHOL', people: ['b', 'c'] }] });
  assert.deepEqual(byId(left.shares), { a: 0, b: 30000 });
  assert.deepEqual(left.draft.participants, ['b'], 'people with nothing are left out of the split');
});

test('a gap against the printed total blocks saving until accepted, then spreads by what people had', () => {
  const base = { people: P, preferences: drinksA, payerId: 'a', items: [{ id: '1', name: 'Beer', amount: 40000, tag: 'ALCOHOL' }, { id: '2', name: 'Dal', amount: 30000, tag: 'VEG' }] };
  const off = planReceipt({ ...base, printedTotal: 70040 });
  assert.equal(off.gap, 40);
  assert.equal(off.draft, null);
  assert.ok(off.shares, 'shares still show while the gap is open');
  const rounded = planReceipt({ ...base, printedTotal: 70040, acceptGap: true });
  assert.equal(sum(rounded.shares), 70040);
  assert.equal(rounded.draft.receipt.adjustment, 40);
  const discount = planReceipt({ ...base, printedTotal: 63000, acceptGap: true });
  assert.deepEqual(byId(discount.shares), { a: 45000, b: 9000, c: 9000 }, '10% off, in proportion');
  assert.throws(() => planReceipt({ ...base, printedTotal: 0, acceptGap: true }), ReceiptError);
});

test('every result adds up to the bill, whatever the people and amounts', () => {
  let seed = 7;
  const rand = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let round = 0; round < 200; round++) {
    const people = P.slice(0, 1 + rand(3)), tags = ['ALCOHOL', 'NON_VEG', 'VEG'];
    const items = Array.from({ length: 1 + rand(6) }, (_, i) => ({ id: `i${i}`, name: `Item ${i}`, amount: 1 + rand(500000), tag: tags[rand(3)], people: [people[rand(people.length)]] }));
    const charges = Array.from({ length: rand(4) }, (_, i) => ({ id: `c${i}`, name: `Tax ${i}`, amount: 1 + rand(50000), scope: ['ALCOHOL', 'FOOD', 'ALL'][rand(3)] }));
    const computed = items.reduce((s, x) => s + x.amount, 0) + charges.reduce((s, x) => s + x.amount, 0);
    const plan = planReceipt({ people, items, charges, payerId: people[0], printedTotal: computed + rand(200) - 100, acceptGap: true });
    assert.equal(sum(plan.shares), plan.total);
    assert.ok(plan.shares.every(share => share.amount >= 0));
    assert.ok(receiptMatches({ ...plan.draft, paidById: people[0], shares: plan.draft.split.entries }, people));
  }
});

test('an itemized bill saves as an exact split, reloads, and survives key reordering; tampering is refused', () => {
  const state = seedState();
  const trip = state.groups.find(group => group.id === 'trip');
  const people = trip.members.map(member => member.id);
  const plan = planReceipt({
    people, payerId: 'asha', preferences: { you: { alcohol: true }, kabir: { diet: 'veg' } },
    items: [{ id: '1', name: 'Kingfisher', amount: 36000, tag: 'ALCOHOL' }, { id: '2', name: 'Prawn curry', amount: 52000, tag: 'NON_VEG' }, { id: '3', name: 'Veg thali', amount: 30000, tag: 'VEG' }],
    charges: [{ id: '4', name: 'VAT', amount: 3600, scope: 'ALCOHOL' }, { id: '5', name: 'GST 5%', amount: 4100, scope: 'FOOD' }],
  });
  const draft = { groupId: 'trip', requestId: 'rq-bill', description: 'Shack dinner', paidById: 'asha', date: '2026-12-10', method: 'exact', ...plan.draft };
  const next = commitDraft(state, draft);
  const saved = next.expenses.at(-1);
  assert.equal(saved.amount, 125700);
  assert.deepEqual(saved.receipt, plan.draft.receipt);
  assert.equal(next.schema, 3);
  validateState(structuredClone(next));
  const reordered = JSON.parse(canonicalJson(next));
  validateState(reordered);
  const tampered = structuredClone(next);
  tampered.expenses.at(-1).receipt.items[0].people = ['kabir'];
  assert.throws(() => validateState(tampered), /itemized bill/);
  const moved = structuredClone(next);
  moved.expenses.at(-1).receipt.items[1].amount += 100;
  assert.throws(() => validateState(moved), /itemized bill/);
  // A correction that changes the amounts keeps the exact split but drops the item list it no longer matches.
  const entries = saved.split.entries.map((entry, i) => i === 0 ? { ...entry, amount: entry.amount + 1000 } : entry);
  const corrected = commitDraft(next, { ...draft, requestId: 'rq-fix', editId: saved.id, baseVersion: 1, amount: saved.amount + 1000, split: { method: 'exact', entries } });
  assert.equal('receipt' in corrected.expenses.at(-1), false);
  validateState(corrected);
});

test('the stored summary is rebuilt from known keys and checked against the group', () => {
  const good = { items: [{ name: 'Tea', amount: 2000, tag: 'VEG', people: ['a'] }], charges: [] };
  assert.deepEqual(normalizeReceipt(good, P), good);
  for (const bad of [
    { ...good, items: [] },
    { ...good, items: [{ ...good.items[0], people: ['zed'] }] },
    { ...good, items: [{ ...good.items[0], tag: 'SHARED_TAX_CHARGE' }] },
    { ...good, items: [{ ...good.items[0], amount: 0 }] },
    { ...good, charges: [{ name: 'GST', amount: 100, scope: 'SOME' }] },
    { ...good, adjustment: 0 },
  ]) assert.throws(() => normalizeReceipt(bad, P), ReceiptError);
  assert.throws(() => shareReceipt({ items: [{ name: 'Tea', amount: 2000, tag: 'VEG', people: ['zed'] }] }, P, 'a'), /Choose who had Tea/);
});
