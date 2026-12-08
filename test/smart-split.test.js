import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedState, commitGroup, commitDraft, commitMembers, validateDraft, validateState } from '../public/domain.js';
import { VoiceFlow } from '../public/conversation.js';
import { WorkspaceFlow } from '../public/workspace-voice.js';
import { validateBatchDraft } from '../public/expense-batch.js';
import { isBalanceQuery, previewText } from '../public/language.js';
import { load, persist } from '../public/storage.js';

// Demo group from the plan: distinct names that speech recognises well.
const demo = () => commitGroup(seedState(), { requestId: 'demo', name: 'Demo', memberNames: ['Priya', 'Rahul', 'Amit', 'Neha'] });
const [PRIYA, RAHUL, AMIT, NEHA] = [0, 1, 2, 3].map(i => `member-demo-${i}`);
const flow = (state = demo(), speaker = PRIYA, extra = {}) => new VoiceFlow({ groups: state.groups, groupId: 'group-demo', actors: new Map([['group-demo', speaker]]), requestId: 'smart-' + Math.random().toString(36).slice(2), ...extra });
const shares = f => Object.fromEntries(validateDraft(f.draft, f.groups).map(s => [s.memberId, s.amount]));
const memory = () => ({ value: null, getItem() { return this.value; }, setItem(_key, value) { this.value = value; } });
const UBER = 'Split 850 for Uber—I paid, Amit owes 500, and Neha owes the rest';

test('the Uber demo sentence previews Amit ₹500 and Neha ₹350 with no AI, in every punctuation and in Hinglish', () => {
  for (const words of [UBER, 'Split 850 for Uber, I paid, Amit owes 500 and Neha owes the rest', 'I paid 850 for Uber Amit owes 500 Neha owes the rest', 'Maine Uber ke liye 850 rupaye diye, Amit 500 dega, baaki Neha degi']) {
    const f = flow(); assert.equal(f.submit(words).preview, true, words);
    assert.equal(f.draft.amount, 85000); assert.equal(f.draft.description, 'Uber'); assert.equal(f.draft.paidById, PRIYA); assert.equal(f.draft.method, 'exact');
    assert.deepEqual(f.draft.participants, [AMIT, NEHA]); assert.deepEqual(shares(f), { [AMIT]: 50000, [NEHA]: 35000 });
    assert.match(previewText(f.draft, f.groups), /Exact amounts/);
  }
});

test('the Truffles sentence previews an equal three-way split', () => {
  const f = flow(demo(), AMIT);
  assert.equal(f.submit('I paid 1,200 rupees for dinner at Truffles, split equally between me, Rahul, and Priya').preview, true, f.detail);
  assert.equal(f.draft.paidById, AMIT); assert.equal(f.draft.description, 'dinner at Truffles'); assert.equal(f.draft.split, undefined);
  assert.deepEqual(shares(f), { [AMIT]: 40000, [RAHUL]: 40000, [PRIYA]: 40000 });
});

test('save → reload keeps the split, upgrades to schema 3 once and re-checks every share', () => {
  const db = memory(), first = demo(), raw = persist(db, first, null);
  const f = flow(first); f.submit(UBER); const action = f.submit('confirm expense'); assert.equal(action.save, true);
  const saved = commitDraft(first, action.draft); assert.equal(saved.schema, 3); assert.ok(saved.groups.every(g => g.version >= 1));
  persist(db, saved, raw);
  const reloaded = load(db); assert.equal(reloaded.error, null);
  const expense = reloaded.state.expenses.at(-1);
  assert.deepEqual(expense.split, { method: 'exact', entries: [{ memberId: AMIT, amount: 50000 }, { memberId: NEHA, rest: true }] });
  assert.deepEqual(expense.shares, [{ memberId: AMIT, amount: 50000 }, { memberId: NEHA, amount: 35000 }]);
  // Sample equal expenses still re-check to the paisa after the upgrade.
  assert.deepEqual(reloaded.state.expenses.slice(0, 4), seedState().expenses);
  // Tampering with a stored part or share is caught on load.
  const tampered = structuredClone(reloaded.state); tampered.expenses.at(-1).split.entries[0].amount = 40000;
  assert.throws(() => validateState(tampered));
  const shifted = structuredClone(reloaded.state); shifted.expenses.at(-1).shares[0].amount = 49999; shifted.expenses.at(-1).shares[1].amount = 35001;
  assert.throws(() => validateState(shifted));
});

test('old ledgers still open; equal saves never upgrade them; a split needs schema 3', () => {
  const v1 = seedState(); assert.equal(validateState(v1).schema, 1);
  const v2 = commitMembers(v1, { requestId: 'add', groupId: 'trip', baseVersion: 1, memberNames: ['Neha'] }); assert.equal(v2.schema, 2);
  const f = new VoiceFlow({ groups: v2.groups, groupId: 'trip', actors: new Map([['trip', 'asha']]), requestId: 'eq' });
  f.submit('I paid 900 for lunch. Split equally between Kabir and me.'); const equal = commitDraft(v2, f.submit('confirm expense').draft);
  assert.equal(equal.schema, 2); validateState(equal);
  const g = new VoiceFlow({ groups: v2.groups, groupId: 'trip', actors: new Map([['trip', 'asha']]), requestId: 'ex' });
  g.submit('I paid 900 for lunch. Kabir owes 600 and Neha owes the rest.'); const upgraded = commitDraft(equal, g.submit('confirm expense').draft);
  assert.equal(upgraded.schema, 3); assert.deepEqual(upgraded.groups[1].members.map(m => m.name), ['You', 'Asha', 'Kabir', 'Neha']); validateState(upgraded);
  const v1split = commitDraft(seedState(), { ...g.draft, groupId: 'trip', participants: ['kabir', 'asha'], split: { method: 'exact', entries: [{ memberId: 'kabir', amount: 60000 }, { memberId: 'asha', rest: true }] }, requestId: 'from-v1' });
  assert.equal(v1split.schema, 3); validateState(v1split);
  assert.throws(() => validateState({ ...upgraded, schema: 2 }), /unsupported format/);
});

test('when parts fall short and the payer is not named, the payer keeps the rest and is marked assumed', () => {
  const f = flow(); f.submit('I paid 850 for Uber. Amit owes 500.');
  assert.equal(f.phase, 'preview'); assert.deepEqual(shares(f), { [AMIT]: 50000, [PRIYA]: 35000 }); assert.deepEqual(f.draft._assumed, [PRIYA]);
});

test('amounts that do not add up ask one question with tap-to-fix choices', () => {
  const under = flow(); under.submit('I paid 850 for Uber. Amit owes 500 and I owe 200.');
  assert.equal(under.session.field, 'split'); assert.match(under.detail, /₹700 of ₹850/);
  assert.equal(under.choose(under.choices.find(c => c.label.startsWith('Amit')).value).preview, true);
  assert.deepEqual(shares(under), { [AMIT]: 65000, [PRIYA]: 20000 });

  const over = flow(); over.submit('I paid 850 for Uber. Amit owes 500 and Neha owes 400.');
  assert.equal(over.session.field, 'split'); assert.deepEqual(over.choices.map(c => c.label), ['Use ₹900 as the total']);
  over.choose(over.choices[0].value); assert.equal(over.phase, 'preview'); assert.equal(over.draft.amount, 90000);

  const missing = flow(); missing.submit('I paid for Uber. Amit owes 500 and Neha owes 350.');
  assert.equal(missing.session.field, 'amount'); missing.choose(missing.choices[0].value);
  assert.equal(missing.phase, 'preview'); assert.equal(missing.draft.amount, 85000);

  const percent = flow(); percent.submit('I paid 1000 for dinner. Amit 60%, Neha 30%.');
  assert.equal(percent.session.field, 'split'); percent.choose(percent.choices.find(c => c.label.endsWith('Priya')).value);
  assert.deepEqual(shares(percent), { [AMIT]: 60000, [NEHA]: 30000, [PRIYA]: 10000 });

  // A typed look-alike of a fix is ignored; only the offered button applies it.
  const typed = flow(); typed.submit('I paid 850 for Uber. Amit owes 500 and Neha owes 400.'); typed.submit('__split:total:1');
  assert.equal(typed.session.field, 'split'); assert.equal(typed.draft.amount, 85000);
});

test('percent, shares, ratio, each, rest-between, exclusions and tip', () => {
  const cases = [
    ['I paid 1000 for dinner. Amit pays 60 percent and Neha pays the rest.', 'percent', { [AMIT]: 60000, [NEHA]: 40000 }],
    ['I paid 900 for dinner, split in the ratio 2:1 between Amit and Neha', 'shares', { [AMIT]: 60000, [NEHA]: 30000 }],
    ['I paid 900 for dinner. Amit gets 2 shares and Neha 1 share.', 'shares', { [AMIT]: 60000, [NEHA]: 30000 }],
    ['I paid 1200 for dinner. Amit and Neha owe 300 each, the rest is on me.', 'exact', { [AMIT]: 30000, [NEHA]: 30000, [PRIYA]: 60000 }],
    ['I paid 1000 for dinner. Amit owes 500 and the rest is split equally between Neha and me.', 'exact', { [AMIT]: 50000, [NEHA]: 25000, [PRIYA]: 25000 }],
    ['I paid 1000 for dinner plus 10% tip. Amit owes 600 and Neha owes 400.', 'exact', { [AMIT]: 66000, [NEHA]: 44000 }],
    ['I paid 1000 for dinner plus 10% tip, split equally between Amit and Neha.', 'equal', { [AMIT]: 55000, [NEHA]: 55000 }],
    ['I paid 900 for pizza. Split equally among everyone except Rahul.', 'equal', { [PRIYA]: 30000, [AMIT]: 30000, [NEHA]: 30000 }],
    ['Maine pizza ke liye 900 rupaye diye. Rahul ko chhodkar sab mein barabar baanto.', 'equal', { [PRIYA]: 30000, [AMIT]: 30000, [NEHA]: 30000 }],
    ['I paid 600 for cab, split fifty-fifty with Amit.', 'equal', { [AMIT]: 30000, [PRIYA]: 30000 }],
  ];
  for (const [words, method, expected] of cases) {
    const f = flow(); f.submit(words); assert.equal(f.phase, 'preview', `${words}: ${f.detail}`);
    assert.equal(f.draft.method, method, words); assert.deepEqual(shares(f), expected, words);
  }
});

test('unknown names still ask; “with Kabir” is not a share; unsupported wording still asks how to split', () => {
  const unknown = flow(); unknown.submit('I paid 850 for Uber. Rohan owes 500 and Neha owes the rest.');
  assert.equal(unknown.session.field, 'member'); assert.equal(unknown.detail, 'Rohan');
  const state = seedState(), trip = new VoiceFlow({ groups: state.groups, groupId: 'trip', actors: new Map([['trip', 'asha']]), requestId: 'saath' });
  trip.submit('Maine 600 rupaye chai ke liye diye Kabir ke saath'); assert.equal(trip.draft._split, undefined);
  const vague = flow(); vague.submit('I paid 900 for dinner. Split it unequally between Amit and Neha.');
  assert.equal(vague.session.field, 'method'); assert.notEqual(vague.phase, 'preview');
});

test('owing words in a split are not balance questions', () => {
  for (const words of ['Amit and Neha owe 300 each', 'I owe 200', 'Neha and I owe the rest']) assert.equal(isBalanceQuery(words), false, words);
  for (const words of ['What do I owe in Goa weekend?', 'Show balances', 'Kitna dena hai?']) assert.equal(isBalanceQuery(words), true, words);
});

test('rule parser goes first for split phrases, so no AI call is made for them', () => {
  const state = demo(), f = new WorkspaceFlow({ state, groups: state.groups, groupId: 'group-demo', contextGroup: true, requestId: 'rule', actors: new Map([['group-demo', PRIYA]]) });
  assert.equal(f.canInterpret(UBER), false);
  assert.equal(f.canInterpret('Priya paid 900 for dinner in Demo and Amit took care of the cab'), true);
  assert.equal(f.phase, 'entry'); assert.equal(f.session, null);
});

test('corrections keep the split; Edit details keeps it too, and the form can switch to equal', () => {
  const state = demo(), f = flow(state); f.submit(UBER); const saved = commitDraft(state, f.submit('confirm expense').draft), expense = saved.expenses.at(-1);
  const fix = flow(saved, PRIYA, { expense }); fix.submit('The description is cab ride');
  assert.equal(fix.phase, 'preview', fix.detail); assert.equal(fix.draft.description, 'cab ride'); assert.deepEqual(fix.draft.split, expense.split);
  assert.equal(commitDraft(saved, fix.submit('confirm expense').draft).expenses.at(-1).version, 2);
  const edit = flow(); edit.submit(UBER); const spoken = structuredClone(edit.draft), value = edit.editPreview(); edit.manual(value);
  assert.deepEqual(edit.draft.split, spoken.split); assert.equal(edit.draft.method, 'exact'); assert.deepEqual(shares(edit), { [AMIT]: 50000, [NEHA]: 35000 });
  assert.equal(edit.draft._assumed, undefined, 'edited values are explicit, so nothing is assumed');
  const plain = flow(); plain.submit(UBER); const equal = plain.editPreview(); plain.manual({ ...equal, method: 'equal', split: undefined });
  assert.equal(plain.draft.split, undefined); assert.equal(plain.draft.method, 'equal'); assert.deepEqual(shares(plain), { [AMIT]: 42500, [NEHA]: 42500 });
});

test('batch drafts accept a split only with its method', () => {
  const f = flow(); f.submit(UBER); const draft = { ...f.draft, needsDate: false };
  assert.deepEqual(validateBatchDraft(draft, f.groups).map(s => s.amount), [50000, 35000]);
  assert.throws(() => validateBatchDraft({ ...draft, method: 'equal' }, f.groups), /how to split/);
  assert.throws(() => validateBatchDraft({ ...draft, split: undefined }, f.groups), /how to split/);
});
