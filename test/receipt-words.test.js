import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readReceiptWords, applyReceiptWords } from '../public/receipt-words.js';
import { preferencesFor, rememberPreferences, validatePreferences, DEFAULT_PREFERENCE } from '../public/meal-preferences.js';
import { planReceipt } from '../public/receipt-split.js';
import { prepareWords } from '../public/auto-language.js';
import { seedState, commitDraft, validateState } from '../public/domain.js';
import { sealChain, verifyChain, signerFrom } from '../public/ledger-chain.js';

// Fictional sample groups only: Goa weekend (you, asha, kabir) and Flatmates (you, rahul-s, priya, rahul-r).
const seed = seedState(), trip = seed.groups.find(g => g.id === 'trip'), flat = seed.groups.find(g => g.id === 'flat');
const people = group => group.members.map(m => m.id);
const lines = [{ id: 'l1', name: '2 x Kingfisher Pint', tag: 'ALCOHOL' }, { id: 'l2', name: 'Prawn Curry', tag: 'NON_VEG' }, { id: 'l3', name: 'Veg Thali', tag: 'VEG' }, { id: 'l4', name: 'GST 5%', tag: 'SHARED_TAX_CHARGE' }];
const read = (text, { group = trip, actorId = 'you' } = {}) => readReceiptWords(prepareWords(text, { spoken: true, fallback: 'en' }).text, { group, people: people(group), lines, actorId });

test('drinks: “only these drink” in Hinglish, Devanagari speech and English', () => {
  // Names keep the order they were said in.
  for (const [text, ids] of [
    ['Alcohol sirf main aur Asha piyenge, baaki sab mein equal', ['you', 'asha']],
    ['अल्कोहल सिर्फ मैं और आशा पिएंगे, बाकी सब में बराबर', ['you', 'asha']],
    ['Only Asha and I drink. Split the rest equally', ['asha', 'you']],
  ]) assert.deepEqual(read(text), { actions: [{ kind: 'alcohol', ids, value: true, only: true }, { kind: 'rest' }], question: null }, text);
  assert.deepEqual(read('Asha aur Guest piyenge').actions, [{ kind: 'alcohol', ids: ['asha', 'you'], value: true, only: false }], 'a drink verb is enough');
  assert.deepEqual(read('Kabir doesn’t drink'.replace('’', "'")).actions, [{ kind: 'alcohol', ids: ['kabir'], value: false }]);
  assert.deepEqual(read('Koi daaru nahi piyega').actions, [{ kind: 'alcohol', ids: people(trip), value: false }]);
});

test('diet, absence and named lines', () => {
  assert.deepEqual(read('Kabir veg hai').actions, [{ kind: 'diet', ids: ['kabir'], value: 'veg', only: false }]);
  assert.deepEqual(read('प्रिया वेज है', { group: flat }).actions, [{ kind: 'diet', ids: ['priya'], value: 'veg', only: false }]);
  assert.deepEqual(read('Asha non veg hai').actions, [{ kind: 'diet', ids: ['asha'], value: 'nonveg', only: false }]);
  assert.deepEqual(read('Rahul Singh nahi aaya', { group: flat }).actions, [{ kind: 'absent', ids: ['rahul-r'] }]);
  assert.deepEqual(read('Prawn curry sirf Asha aur main ne khaya').actions, [{ kind: 'line', lineIds: ['l2'], ids: ['you', 'asha'] }]);
  assert.deepEqual(read('Asha and me had the prawn curry').actions, [{ kind: 'line', lineIds: ['l2'], ids: ['you', 'asha'] }]);
  assert.deepEqual(read('Kingfisher Asha aur Kabir ki').actions, [{ kind: 'line', lineIds: ['l1'], ids: ['asha', 'kabir'] }]);
});

test('unknown, unclear or missing people ask one question and change nothing', () => {
  assert.deepEqual(read('Tyagi veg hai'), { actions: [], question: 'Who is “tyagi”? I can’t find them in Goa weekend.' });
  assert.deepEqual(read('Rahul veg hai', { group: flat }), { actions: [], question: 'Which rahul: Rahul Sharma or Rahul Singh?' });
  assert.match(read('Alcohol sirf main piyunga', { actorId: null }).question, /Choose who’s adding in Goa weekend first/);
  assert.match(read('Kabir veg hai, Tyagi nahi aaya').question, /tyagi/, 'one bad clause stops the whole sentence');
  assert.equal(read('Kabir veg hai, Tyagi nahi aaya').actions.length, 0);
  assert.match(read('what a lovely evening').question, /couldn’t use/);
  assert.match(read('Alcohol piyenge').question, /Who had drinks/);
  assert.match(read('').question, /Say who had what/);
});

test('applying words changes the review model and says what changed', () => {
  const model = { people: people(trip), lines: lines.map(line => ({ ...line })), preferences: Object.fromEntries(people(trip).map(id => [id, { alcohol: id === 'kabir', diet: 'nonveg' }])) };
  const nameOf = id => trip.members.find(m => m.id === id).name;
  const said = applyReceiptWords(model, [...read('Alcohol sirf main aur Asha piyenge').actions, ...read('Kabir veg hai').actions], nameOf);
  assert.deepEqual(model.preferences, { you: { alcohol: true, diet: 'nonveg' }, asha: { alcohol: true, diet: 'nonveg' }, kabir: { alcohol: false, diet: 'veg' } });
  assert.equal(said, 'Done: You and Asha drink; nobody else does; Kabir: veg.');
  applyReceiptWords(model, read('Kabir nahi aaya').actions, nameOf);
  assert.deepEqual(model.people, ['you', 'asha']);
  // The preferences then drive the split: the beer goes to the two drinkers only.
  const plan = planReceipt({ people: model.people, preferences: model.preferences, payerId: 'asha', items: [{ id: 'l1', name: 'Beer', amount: 40000, tag: 'ALCOHOL' }] });
  assert.deepEqual(plan.shares.map(s => s.amount), [20000, 20000]);
});

test('remembered settings keep only what differs from the default and are checked on load', () => {
  assert.deepEqual(preferencesFor(seed, trip), { you: DEFAULT_PREFERENCE, asha: DEFAULT_PREFERENCE, kabir: DEFAULT_PREFERENCE });
  const settings = { you: { alcohol: true, diet: 'nonveg' }, asha: { alcohol: false, diet: 'nonveg' }, kabir: { alcohol: false, diet: 'veg' } };
  const next = rememberPreferences(seed, 'trip', settings);
  assert.deepEqual(next.preferences, { trip: { you: { alcohol: true, diet: 'nonveg' }, kabir: { alcohol: false, diet: 'veg' } } });
  assert.deepEqual(preferencesFor(next, trip).kabir, { alcohol: false, diet: 'veg' });
  assert.equal(rememberPreferences(next, 'trip', settings), next, 'no change, same state');
  assert.equal(rememberPreferences(next, 'trip', { you: DEFAULT_PREFERENCE, kabir: DEFAULT_PREFERENCE }).preferences.trip, undefined, 'all defaults store nothing');
  assert.throws(() => rememberPreferences(seed, 'trip', { you: { alcohol: 'yes', diet: 'veg' } }), /invalid/);
  validateState(next);
  for (const bad of [{ nowhere: { you: DEFAULT_PREFERENCE } }, { trip: { priya: DEFAULT_PREFERENCE } }, { trip: { you: { alcohol: true } } }, { trip: {} }, []]) {
    assert.throws(() => validatePreferences({ ...seed, preferences: bad }), /drinks and veg settings/);
  }
});

test('a bill saved with Remember ticked keeps the settings in the same save, covered by the change history', async () => {
  const { subtle } = globalThis.crypto;
  const signer = await signerFrom(await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']), subtle);
  const settings = { you: { alcohol: true, diet: 'nonveg' }, asha: { alcohol: false, diet: 'nonveg' }, kabir: { alcohol: false, diet: 'veg' } };
  const plan = planReceipt({ people: people(trip), preferences: settings, payerId: 'asha', items: [{ id: 'l1', name: 'Beer', amount: 40000, tag: 'ALCOHOL' }, { id: 'l2', name: 'Dal', amount: 30000, tag: 'VEG' }] });
  const draft = { groupId: 'trip', requestId: 'rq-pref', description: 'Shack dinner', paidById: 'asha', date: '2026-12-10', method: 'exact', ...plan.draft, preferences: settings };
  // The same two steps saveExpense takes inside its lock.
  const committed = rememberPreferences(commitDraft(seed, draft), draft.groupId, draft.preferences);
  const sealed = await sealChain(seed, committed, { kind: 'expense', signer, now: Date.UTC(2026, 11, 10) });
  assert.ok(sealed.chain.at(-1).items.some(item => item.id === 'p:trip'));
  assert.equal((await verifyChain(sealed)).status, 'ok');
  validateState(sealed);
  const tampered = structuredClone(sealed);
  tampered.preferences.trip.kabir.diet = 'nonveg';
  assert.equal((await verifyChain(tampered)).status, 'broken', 'changing remembered settings outside the app shows in the history check');
});
