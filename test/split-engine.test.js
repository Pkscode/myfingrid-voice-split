import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate, computeSplit, normalizeSplit, SplitError } from '../public/split-engine.js';

const amounts = shares => Object.fromEntries(shares.map(s => [s.memberId, s.amount]));
const code = (fn, expected) => assert.throws(fn, error => error instanceof SplitError && error.code === expected);

test('exact split with “the rest” gives the demo answer to the paisa', () => {
  const split = { method: 'exact', entries: [{ memberId: 'amit', amount: 50000 }, { memberId: 'neha', rest: true }] };
  assert.deepEqual(amounts(computeSplit(85000, split, 'you')), { amit: 50000, neha: 35000 });
});

test('the rest is shared by largest remainder, payer first on ties', () => {
  const split = { method: 'exact', entries: [{ memberId: 'a', amount: 100 }, { memberId: 'b', rest: true }, { memberId: 'c', rest: true }, { memberId: 'd', rest: true }] };
  assert.deepEqual(amounts(computeSplit(10100, split, 'c')), { a: 100, b: 3333, c: 3334, d: 3333 });
  assert.deepEqual(amounts(computeSplit(10101, split, 'x')), { a: 100, b: 3334, c: 3334, d: 3333 });
});

test('percent and shares add up exactly, including rest percentages', () => {
  assert.deepEqual(amounts(computeSplit(100000, { method: 'percent', entries: [{ memberId: 'a', basisPoints: 6000 }, { memberId: 'b', basisPoints: 4000 }] }, 'a')), { a: 60000, b: 40000 });
  assert.deepEqual(amounts(computeSplit(10000, { method: 'percent', entries: [{ memberId: 'a', basisPoints: 5000 }, { memberId: 'b', rest: true }, { memberId: 'c', rest: true }] }, 'a')), { a: 5000, b: 2500, c: 2500 });
  assert.deepEqual(amounts(computeSplit(100, { method: 'shares', entries: [{ memberId: 'a', weight: 1 }, { memberId: 'b', weight: 1 }, { memberId: 'c', weight: 1 }] }, 'b')), { a: 33, b: 34, c: 33 });
  assert.deepEqual(amounts(computeSplit(90000, { method: 'shares', entries: [{ memberId: 'a', weight: 2 }, { memberId: 'b', weight: 1 }] }, 'a')), { a: 60000, b: 30000 });
});

test('a tip on an exact split is spread in proportion to each part', () => {
  const split = { method: 'exact', entries: [{ memberId: 'a', amount: 60000 }, { memberId: 'b', amount: 40000 }], extra: 10000 };
  assert.deepEqual(amounts(computeSplit(110000, split, 'a')), { a: 66000, b: 44000 });
});

test('totals that do not add up return a code the conversation can ask about', () => {
  const exact = entries => ({ method: 'exact', entries });
  code(() => computeSplit(85000, exact([{ memberId: 'a', amount: 50000 }, { memberId: 'b', amount: 30000 }]), 'a'), 'under');
  code(() => computeSplit(85000, exact([{ memberId: 'a', amount: 50000 }, { memberId: 'b', amount: 40000 }]), 'a'), 'over');
  code(() => computeSplit(85000, exact([{ memberId: 'a', amount: 85000 }, { memberId: 'b', rest: true }]), 'a'), 'zero-share');
  code(() => computeSplit(100, { method: 'percent', entries: [{ memberId: 'a', basisPoints: 6000 }, { memberId: 'b', basisPoints: 3900 }] }, 'a'), 'percent-under');
  code(() => computeSplit(100, { method: 'percent', entries: [{ memberId: 'a', basisPoints: 6000 }, { memberId: 'b', basisPoints: 4100 }] }, 'a'), 'percent-over');
  code(() => computeSplit(100, exact([{ memberId: 'a', amount: 0 }, { memberId: 'b', rest: true }]), 'a'), 'zero-share');
  code(() => computeSplit(100, exact([{ memberId: 'a', amount: 50 }, { memberId: 'a', rest: true }]), 'a'), 'duplicate');
});

test('only the exact stored shape is accepted', () => {
  assert.deepEqual(normalizeSplit({ method: 'exact', entries: [{ memberId: 'a', amount: 5, note: 'x' }, { memberId: 'b', rest: true }] }), { method: 'exact', entries: [{ memberId: 'a', amount: 5 }, { memberId: 'b', rest: true }] });
  code(() => normalizeSplit({ method: 'equal', entries: [{ memberId: 'a' }] }), 'invalid');
  code(() => normalizeSplit({ method: 'shares', entries: [{ memberId: 'a', rest: true }] }), 'zero-share');
  code(() => normalizeSplit({ method: 'percent', entries: [{ memberId: 'a', basisPoints: 10000 }], extra: 5 }), 'invalid');
  code(() => normalizeSplit({ method: 'exact', entries: Array.from({ length: 21 }, (_, i) => ({ memberId: 'm' + i, amount: 1 })) }), 'invalid');
});

test('randomised splits always add up to the total with no negative share', () => {
  let seed = 7;
  const random = max => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
  for (let run = 0; run < 2000; run++) {
    const count = 1 + random(20), ids = Array.from({ length: count }, (_, i) => 'm' + i), total = 1 + random(1_000_000_000);
    const weights = ids.map(() => random(1000));
    if (weights.every(w => w === 0)) weights[0] = 1;
    const parts = allocate(total, weights, ids, ids[random(count)]);
    assert.equal(parts.reduce((s, p) => s + p, 0), total);
    assert.ok(parts.every(p => Number.isSafeInteger(p) && p >= 0));
    const restCount = 1 + random(count), fixed = ids.slice(restCount).map(() => 1 + random(1000));
    const exactTotal = fixed.reduce((s, v) => s + v, 0) + 1 + random(100000);
    const split = { method: 'exact', entries: ids.map((memberId, i) => i < restCount ? { memberId, rest: true } : { memberId, amount: fixed[i - restCount] }) };
    assert.equal(computeSplit(exactTotal, split, ids[0]).reduce((s, p) => s + p.amount, 0), exactTotal);
  }
});
