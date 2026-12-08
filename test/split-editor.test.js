import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedState, commitGroup, validateDraft } from '../public/domain.js';
import { VoiceFlow, memberChoices } from '../public/conversation.js';
import { WorkspaceFlow } from '../public/workspace-voice.js';
import { interpretationSchema, validateInterpretation } from '../public/ai-fields.js';
import { editorState, editorSplit, editorFooter, splitRest } from '../public/split-editor.js';
import { wordRoles } from '../public/word-roles.js';
import { SplitError } from '../public/split-engine.js';

// Phase 8: the split editor, the words view, sound-alike taps and AI shares (schema v2). Fictional demo group.
const state = commitGroup(seedState(), { requestId: 'demo', name: 'Demo', memberNames: ['Priya', 'Rahul', 'Amit', 'Neha'] });
const group = state.groups.find(g => g.id === 'group-demo');
const [PRIYA, RAHUL, AMIT, NEHA] = [0, 1, 2, 3].map(i => `member-demo-${i}`);
const names = { [PRIYA]: 'Priya', [RAHUL]: 'Rahul', [AMIT]: 'Amit', [NEHA]: 'Neha' };
const flow = () => new VoiceFlow({ groups: state.groups, groupId: 'group-demo', actors: new Map([['group-demo', PRIYA]]), requestId: 'p8-' + Math.random().toString(36).slice(2) });
const shares = (draft, groups = state.groups) => Object.fromEntries(validateDraft(draft, groups).map(s => [s.memberId, s.amount]));
const UBER = 'Split 850 for Uber—I paid, Amit owes 500, and Neha owes the rest';
// Editor state as a person would leave it: which rows are ticked and what was typed.
const typed = (method, rows, tip = '') => ({ method, order: [], tip, rows: group.members.map(m => ({ memberId: m.id, on: m.id in rows, value: rows[m.id] === 'rest' ? '' : rows[m.id] ?? '', rest: rows[m.id] === 'rest' })) });

test('an editor-built split saves exactly like the spoken one', () => {
  const spoken = flow(); assert.equal(spoken.submit(UBER).preview, true);
  const built = editorSplit(typed('exact', { [AMIT]: '500', [NEHA]: 'rest' }), 85000, PRIYA, names);
  assert.deepEqual(built, { participants: [AMIT, NEHA], method: 'exact', split: spoken.draft.split });
  // Typed into the manual path instead of spoken: identical stored split and identical shares, to the paisa.
  const typedFlow = flow(); assert.equal(typedFlow.submit(UBER).preview, true);
  typedFlow.manual({ ...typedFlow.editPreview(), ...built });
  assert.deepEqual(typedFlow.draft.split, spoken.draft.split);
  assert.deepEqual(shares(typedFlow.draft), shares(spoken.draft));
  assert.deepEqual(shares(spoken.draft), { [AMIT]: 50000, [NEHA]: 35000 });
  // Opening the editor on the spoken draft and saving unchanged gives the same split back.
  const reopened = editorState(spoken.draft, group.members);
  assert.equal(reopened.method, 'exact');
  assert.deepEqual(editorSplit(reopened, spoken.draft.amount, spoken.draft.paidById, names), built);
});

test('the editor footer says what is left, over or complete, and the checks name the person to fix', () => {
  const short = typed('exact', { [AMIT]: '500', [NEHA]: '' });
  assert.equal(editorFooter(short, 85000), '₹350 left to assign');
  assert.throws(() => editorSplit(short, 85000, PRIYA, names), e => e instanceof SplitError && /Enter an amount for Neha, or mark them as the rest/.test(e.message));
  const filled = splitRest(short);
  assert.equal(filled.rows.find(r => r.memberId === NEHA).rest, true);
  assert.equal(editorFooter(filled, 85000), '₹350 for the rest');
  assert.equal(editorFooter(typed('exact', { [AMIT]: '500', [NEHA]: '350' }), 85000), 'Adds up ✓');
  assert.equal(editorFooter(typed('exact', { [AMIT]: '900' }), 85000), '₹50 over the total');
  assert.throws(() => editorSplit(typed('exact', { [AMIT]: '900' }), 85000, PRIYA, names), e => e.code === 'over');
  assert.equal(editorFooter(typed('percent', { [AMIT]: '60', [NEHA]: '40' }), 85000), '100% ✓');
  assert.equal(editorFooter(typed('percent', { [AMIT]: '60' }), 85000), '60% · 40% left to assign');
  assert.throws(() => editorSplit(typed('percent', { [AMIT]: '60' }), 85000, PRIYA, names), e => e.code === 'percent-under');
  assert.equal(editorFooter(typed('shares', { [AMIT]: '2', [NEHA]: '1' }), 90000), '3 shares in all');
  assert.equal(editorFooter(typed('equal', { [AMIT]: '', [NEHA]: '' }), 85000), 'About ₹425 each, 2 people');
  assert.throws(() => editorSplit(typed(null, { [AMIT]: '' }), 85000, PRIYA, names), e => e.code === 'method');
  assert.throws(() => editorSplit(typed('equal', {}), 85000, PRIYA, names), e => e.code === 'none');
  // A tip on an exact split is spread in proportion; the stored split keeps it as `extra`.
  const tipped = editorSplit(typed('exact', { [AMIT]: '500', [NEHA]: 'rest' }, '100'), 95000, PRIYA, names);
  assert.equal(tipped.split.extra, 10000);
  assert.deepEqual(shares({ groupId: 'group-demo', requestId: 'tip', amount: 95000, description: 'Uber', paidById: PRIYA, date: '2026-12-09', ...tipped }), { [AMIT]: 55882, [NEHA]: 39118 });
});

test('the words view marks the amounts, payer, people, the rest and what it was for, without losing a word', () => {
  const f = flow(); f.submit(UBER);
  const pieces = wordRoles(UBER, f.draft, group);
  assert.equal(pieces.map(p => p.text).join(''), UBER);
  assert.deepEqual(pieces.filter(p => p.role).map(p => [p.text, p.role]), [['850', 'amount'], ['Uber', 'what'], ['I', 'payer'], ['Amit', 'person'], ['500', 'amount'], ['Neha', 'person'], ['the rest', 'rest']]);
});

test('an unknown name offers sound-alike members as taps and never picks one silently', () => {
  const choices = memberChoices('Neeha', group);
  assert.deepEqual(choices[0], { label: 'Did you mean Neha?', value: NEHA, suggested: true });
  assert.ok(choices.slice(1).every(c => !c.suggested));
  assert.deepEqual(choices.map(c => c.value).sort(), [PRIYA, RAHUL, AMIT, NEHA].sort());
  const f = flow(); f.submit('I paid 600 for lunch, split equally between me and Neeha');
  assert.equal(f.session.field, 'member');
  assert.equal(f.draft.participants, null, 'nothing is applied before the tap');
  assert.equal(f.session.choices[0].label, 'Did you mean Neha?');
  assert.equal(f.choose(NEHA).preview, true);
  assert.deepEqual(shares(f.draft), { [PRIYA]: 30000, [NEHA]: 30000 });
});

// AI schema v2: each person's clause copied literally; the app does the maths.
const expense = fields => ({ amountText: null, description: null, payerText: null, participantTexts: null, splitMethod: null, shares: null, dateText: null, ...fields });
const check = (text, fields) => validateInterpretation({ kind: 'expense', groupName: null, memberNames: [], speakerText: null, expense: expense(fields) }, text);
const amount = (nameText, valueText) => ({ nameText, kind: 'amount', valueText }), rest = nameText => ({ nameText, kind: 'rest', valueText: null });

test('AI shares are checked against the words: copied values pass, computed, invented or dropped ones fail', () => {
  const item = interpretationSchema.properties.expenses.items;
  assert.ok(item.required.includes('shares'));
  assert.deepEqual(item.properties.splitMethod.enum, ['equal', 'exact', 'percent', 'shares', 'unsupported', null]);
  const uber = { amountText: '850', description: 'Uber', payerText: 'me', splitMethod: 'exact' };
  assert.deepEqual(check(UBER, { ...uber, shares: [amount('Amit', '500'), rest('Neha')] }).expense.shares, [amount('Amit', '500'), rest('Neha')]);
  assert.throws(() => check(UBER, { ...uber, shares: [amount('Amit', '500'), amount('Neha', '350')] }), /A split value was not in your words/, 'the model computed 350');
  assert.throws(() => check(UBER, { ...uber, shares: [amount('Rohan', '500'), rest('Neha')] }), /A named person was not in your words/);
  assert.throws(() => check(UBER, { ...uber, shares: [amount('Amit', '400'), rest('Neha')] }), /A split value was not in your words/);
  assert.throws(() => check(UBER, { ...uber, splitMethod: 'percent', shares: [amount('Amit', '500'), rest('Neha')] }), /Invalid split shares/);
  assert.throws(() => check(UBER, { ...uber, shares: null }), /Invalid split shares/);
  assert.throws(() => check(UBER, { ...uber, shares: [rest('Neha')] }), /Invalid split shares/);
  assert.throws(() => check('I paid 1000 for dinner, Amit owes 500, Neha owes 300, tip 200', { amountText: '1000', description: 'dinner', payerText: 'me', splitMethod: 'exact', shares: [amount('Amit', '500'), amount('Neha', '300')] }), /Each spoken amount must be used once/);
  const percent = 'I paid 1000 for dinner, Amit 60%, Neha 40%', pct = (nameText, valueText) => ({ nameText, kind: 'percent', valueText });
  assert.ok(check(percent, { amountText: '1000', description: 'dinner', payerText: 'me', splitMethod: 'percent', shares: [pct('Amit', '60'), pct('Neha', '40')] }));
  assert.throws(() => check(percent, { amountText: '1000', description: 'dinner', payerText: 'me', splitMethod: 'equal' }), /Unsupported split intent/);
  assert.ok(check('Amit and Neha owe 300 each for the 600 cab, I paid', { amountText: '600', description: 'cab', payerText: 'me', splitMethod: 'exact', shares: [amount('Amit', '300'), amount('Neha', '300')] }));
  assert.ok(check('I paid 900 for pizza, Amit 2 shares, Neha one share', { amountText: '900', description: 'pizza', payerText: 'me', splitMethod: 'shares', shares: [{ nameText: 'Amit', kind: 'shares', valueText: '2' }, { nameText: 'Neha', kind: 'shares', valueText: '1' }] }));
  assert.throws(() => check('I paid 900 for pizza, Amit and Neha split it but not Rahul, except Neha pays half', { amountText: '900', description: 'pizza', payerText: 'me', splitMethod: 'exact', shares: [amount('Amit', '900')] }), /Unsupported split intent|A split value/);
  // A v1 reply (no shares key) still validates and reads as shares: null.
  const { shares: _none, ...v1 } = expense({ amountText: '900', description: 'dinner', payerText: 'me', participantTexts: ['me', 'Amit'], splitMethod: 'equal' });
  assert.equal(validateInterpretation({ kind: 'expense', groupName: null, memberNames: [], speakerText: null, expense: v1 }, 'I paid 900 for dinner, split equally with Amit').expense.shares, null);
});

test('AI shares fill the split when the rules cannot, and an edit keeps them', () => {
  const words = 'Priya covered the 1200 hotel. Amit gives back 700 and Neha handles the remaining part';
  const w = new WorkspaceFlow({ state, groups: state.groups, groupId: 'group-demo', requestId: 'p8-ai', actors: new Map([['group-demo', PRIYA]]) }); w.contextGroup = true;
  const proposal = { kind: 'expense', groupName: null, memberNames: [], speakerText: null, expenses: [{ sourceText: words, ...expense({ amountText: '1200', description: 'hotel', payerText: 'Priya', splitMethod: 'exact', shares: [amount('Amit', '700'), rest('Neha')] }) }] };
  assert.equal(w.receiveInterpretation(proposal, words, w.ticket()).preview, true);
  assert.equal(w.draft.method, 'exact');
  assert.deepEqual(shares(w.draft, w.groups), { [AMIT]: 70000, [NEHA]: 50000 });
});

test('a new group’s AI split survives Edit details and renaming the group', () => {
  const clause = 'Priya covered the 1200 hotel. Amit gives back 700 and Neha handles the remaining part', words = 'Create Trip with Priya, Amit and Neha. ' + clause;
  const fresh = seedState(), w = new WorkspaceFlow({ state: fresh, groups: fresh.groups, groupId: 'flat', requestId: 'p8-trip', actors: new Map() });
  const proposal = { kind: 'create_group', groupName: 'Trip', memberNames: ['Priya', 'Amit', 'Neha'], speakerText: null, expenses: [{ sourceText: clause, ...expense({ amountText: '1200', description: 'hotel', payerText: 'Priya', splitMethod: 'exact', shares: [amount('Amit', '700'), rest('Neha')] }) }] };
  assert.equal(w.receiveInterpretation(proposal, words, w.ticket()).preview, true);
  const id = name => w.group.members.find(m => m.name === name).id;
  assert.deepEqual(shares(w.draft, w.groups), { [id('Amit')]: 70000, [id('Neha')]: 50000 });
  // Edit details: the split is carried as literal shares, so renaming the group rebuilds the same split.
  const edit = w.editPreview(); w.manual({ ...edit, split: { ...edit.split, entries: [{ memberId: id('Amit'), amount: 80000 }, { memberId: id('Neha'), rest: true }] } });
  assert.deepEqual(w.aiExpense.shares, [amount('Amit', '800.00'), rest('Neha')]);
  assert.equal(w.aiExpense.splitMethod, 'exact');
  w.updateAction('Trip revised', w.operation.memberNames);
  assert.equal(w.phase, 'preview', w.detail);
  assert.deepEqual(shares(w.draft, w.groups), { [id('Amit')]: 80000, [id('Neha')]: 40000 });
});
