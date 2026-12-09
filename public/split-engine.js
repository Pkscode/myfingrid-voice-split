// Deterministic non-equal splits in integer paise. Equal splits stay in domain.splitEqual, unchanged.
// A saved split is {method, entries, extra?}; its shares are recomputed from it on every load.
export const SPLIT_METHODS = ['exact', 'percent', 'shares'];
const KEY = { exact: 'amount', percent: 'basisPoints', shares: 'weight' };
const LIMIT = { exact: 1_000_000_000, percent: 10_000, shares: 1_000 };

export class SplitError extends Error {
  constructor(code, message, info = {}) { super(message); this.code = code; Object.assign(this, info); }
}
const fail = (code, message, info) => { throw new SplitError(code, message, info); };
const positive = (value, max) => Number.isSafeInteger(value) && value > 0 && value <= max;

// Largest remainder: leftover paise go to the largest fractional parts; ties go to the payer, then the earlier entry.
export function allocate(total, weights, ids, payerId) {
  const sum = weights.reduce((s, w) => s + BigInt(w), 0n);
  if (sum <= 0n) fail('zero-share', 'Every share needs a value above zero.');
  const parts = weights.map((w, i) => { const n = BigInt(total) * BigInt(w); return { i, amount: Number(n / sum), rem: n % sum }; });
  let left = total - parts.reduce((s, p) => s + p.amount, 0);
  const rank = p => ids[p.i] === payerId ? -1 : p.i;
  for (const part of [...parts].sort((a, b) => a.rem === b.rem ? rank(a) - rank(b) : a.rem > b.rem ? -1 : 1)) {
    if (!left) break;
    part.amount++; left--;
  }
  return parts.map(p => p.amount);
}

// Rebuilds a split from known keys only, so stored data must already be in this exact shape.
export function normalizeSplit(split) {
  if (!split || typeof split !== 'object' || !SPLIT_METHODS.includes(split.method) || !Array.isArray(split.entries) || !split.entries.length || split.entries.length > 20) fail('invalid', 'This split is invalid.');
  const key = KEY[split.method];
  const entries = split.entries.map(entry => {
    if (!entry || typeof entry.memberId !== 'string' || !entry.memberId) fail('invalid', 'This split is invalid.');
    if (entry.rest === true && split.method !== 'shares') return { memberId: entry.memberId, rest: true };
    if (!positive(entry[key], LIMIT[split.method])) fail('zero-share', 'Each person’s part must be more than zero.');
    return { memberId: entry.memberId, [key]: entry[key] };
  });
  if (new Set(entries.map(e => e.memberId)).size !== entries.length) fail('duplicate', 'Each person can appear only once in a split.');
  const value = { method: split.method, entries };
  if (split.extra !== undefined) {
    if (split.method !== 'exact' || !positive(split.extra, LIMIT.exact)) fail('invalid', 'This split is invalid.');
    value.extra = split.extra;
  }
  return value;
}

export function computeSplit(amount, split, payerId) {
  if (!Number.isSafeInteger(amount) || amount <= 0) fail('invalid', 'Enter a total above zero.');
  const { method, entries, extra = 0 } = normalizeSplit(split);
  const ids = entries.map(e => e.memberId), share = values => ids.map((memberId, i) => ({ memberId, amount: values[i] }));
  if (method === 'shares') return share(allocate(amount, entries.map(e => e.weight), ids, payerId));
  const rest = entries.filter(e => e.rest);
  if (method === 'percent') {
    const fixed = entries.reduce((s, e) => s + (e.basisPoints ?? 0), 0);
    if (fixed > 10_000) fail('percent-over', 'The percentages add up to more than 100%.', { assigned: fixed });
    if (!rest.length && fixed < 10_000) fail('percent-under', 'The percentages add up to less than 100%.', { assigned: fixed, left: 10_000 - fixed });
    if (rest.length && fixed === 10_000) fail('zero-share', 'Nothing is left for “the rest”.', { assigned: fixed });
    // Each rest member's weight is (100% − fixed) / rest count; scale everything by the count to stay in integers.
    return share(allocate(amount, entries.map(e => e.rest ? 10_000 - fixed : e.basisPoints * Math.max(rest.length, 1)), ids, payerId));
  }
  if (extra >= amount) fail('invalid', 'The tip must be less than the total.');
  const base = amount - extra, fixed = entries.reduce((s, e) => s + (e.amount ?? 0), 0);
  if (fixed > base) fail('over', 'The amounts add up to more than the total.', { assigned: fixed, total: base });
  if (!rest.length && fixed < base) fail('under', 'The amounts add up to less than the total.', { assigned: fixed, left: base - fixed, total: base });
  if (rest.length && fixed === base) fail('zero-share', 'Nothing is left for “the rest”.', { assigned: fixed, total: base });
  const restIds = rest.map(e => e.memberId), restAmounts = rest.length ? allocate(base - fixed, rest.map(() => 1), restIds, payerId) : [];
  const baseShares = entries.map(e => e.rest ? restAmounts[restIds.indexOf(e.memberId)] : e.amount);
  // A tip on an exact split is spread in proportion to each person's part.
  const extras = extra ? allocate(extra, baseShares, ids, payerId) : ids.map(() => 0);
  return share(baseShares.map((value, i) => value + extras[i]));
}
