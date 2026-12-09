import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueDates, dueOccurrences, nextDueDate, commitRecurring, updateRecurring, skipOccurrence, setPaused, mentions, occurrenceId } from '../public/recurring.js';
import { seedState, commitGroup, commitMembers, commitDraft, balances, validateState } from '../public/domain.js';
import { WorkspaceFlow } from '../public/workspace-voice.js';
import { sealChain, verifyChain } from '../public/ledger-chain.js';

// A fictional flat of three, with Asha adding.
const flat = () => {
  const state = commitGroup(seedState(), { requestId: 'h', name: 'Hostel flat', memberNames: ['Shivam Rao', 'Asha Iyer', 'Kabir Das'] });
  return { state, group: state.groups.at(-1) };
};
const wifi = (extra = {}) => {
  const { state, group } = flat(), ids = group.members.map(m => m.id);
  const next = commitRecurring(state, { requestId: 'w', groupId: group.id, name: 'Wi-Fi', frequency: 'monthly', startDate: '2026-11-01', participants: ids, actorId: ids[1], ...extra });
  return { state: next, group, ids, template: next.recurring[0] };
};
const voice = (state, group, due, language = 'en') => new WorkspaceFlow({ state, groups: state.groups, groupId: group.id, actors: new Map([[group.id, group.members[1].id]]), requestId: 'fresh', language, contextGroup: true, due });

test('due dates: monthly keeps the day or the month’s last day; weekly steps by seven days', () => {
  const base = { id: 'rec-a', paused: false, skips: [] };
  assert.deepEqual(dueDates({ ...base, frequency: 'monthly', startDate: '2026-01-31', since: '2026-01-31' }, '2026-04-30'), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepEqual(dueDates({ ...base, frequency: 'monthly', startDate: '2027-12-31', since: '2027-12-31' }, '2028-02-29'), ['2027-12-31', '2028-01-31', '2028-02-29']);
  assert.deepEqual(dueDates({ ...base, frequency: 'weekly', startDate: '2026-12-01', since: '2026-12-01' }, '2026-12-20'), ['2026-12-01', '2026-12-08', '2026-12-15']);
  assert.deepEqual(dueDates({ ...base, frequency: 'weekly', startDate: '2026-12-01', since: '2026-12-10' }, '2026-12-20'), ['2026-12-15'], 'nothing before since');
  assert.deepEqual(dueDates({ ...base, paused: true, frequency: 'weekly', startDate: '2026-12-01', since: '2026-12-01' }, '2026-12-20'), []);
  assert.equal(nextDueDate({ ...base, frequency: 'monthly', startDate: '2026-11-01', since: '2026-11-01' }, '2026-12-10'), '2027-01-01');
});

test('each due date is exactly one waiting draft that leaves balances alone; saving it marks that date done', () => {
  const { state, group, ids, template } = wifi();
  validateState(state);
  assert.deepEqual(balances(state, group.id).map(b => b.net), [0, 0, 0], 'a template is not an expense');
  const due = dueOccurrences(state, '2026-12-10');
  assert.deepEqual(due.map(d => d.dueDate), ['2026-11-01', '2026-12-01']);
  assert.deepEqual(due[1].draft, { groupId: group.id, requestId: occurrenceId(template, '2026-12-01'), amount: null, description: 'Wi-Fi', paidById: null, participants: ids, date: '2026-12-01', method: 'equal' });
  assert.equal(due[1].review, false);
  const saved = commitDraft(state, { ...due[1].draft, amount: 120000, paidById: ids[0], actorId: ids[1] });
  validateState(saved);
  assert.deepEqual(balances(saved, group.id).map(b => b.net), [80000, -40000, -40000]);
  assert.deepEqual(dueOccurrences(saved, '2026-12-10').map(d => d.dueDate), ['2026-11-01'], 'the saved date is no longer waiting');
  assert.equal(commitDraft(saved, { ...due[1].draft, amount: 999, paidById: ids[2] }), saved, 'a repeated save of the same date changes nothing');
});

test('skip one date, pause, and resume from the resume day (missed dates don’t pile up)', () => {
  const { state, ids, template } = wifi();
  const skipped = skipOccurrence(state, { requestId: 's', id: template.id, dueDate: '2026-11-01', actorId: ids[0] });
  validateState(skipped);
  assert.deepEqual(dueOccurrences(skipped, '2026-12-10').map(d => d.dueDate), ['2026-12-01']);
  assert.throws(() => skipOccurrence(skipped, { requestId: 's2', id: template.id, dueDate: '2026-11-01', actorId: ids[0] }), /not waiting/);
  assert.throws(() => skipOccurrence(skipped, { requestId: 's3', id: template.id, dueDate: '2027-01-01', actorId: ids[0] }), /not waiting/, 'a future date cannot be skipped yet');
  const paused = setPaused(skipped, { requestId: 'p', id: template.id, paused: true, actorId: ids[0], on: '2026-12-10' });
  assert.deepEqual(dueOccurrences(paused, '2027-03-10'), []);
  assert.equal(nextDueDate(paused.recurring[0], '2026-12-10'), null);
  const resumed = setPaused(paused, { requestId: 'r', id: template.id, paused: false, actorId: ids[0], on: '2027-03-10' });
  validateState(resumed);
  assert.deepEqual(dueOccurrences(resumed, '2027-04-02').map(d => d.dueDate), ['2027-04-01']);
  assert.equal(setPaused(resumed, { requestId: 'r2', id: template.id, paused: false, actorId: ids[0] }), resumed);
});

test('edits apply from today on; saved expenses keep their split; percent and share rules carry over', () => {
  const { state, ids, template } = wifi();
  const paid = commitDraft(state, { ...dueOccurrences(state, '2026-12-10')[1].draft, amount: 120000, paidById: ids[0] });
  const rule = { method: 'percent', entries: [{ memberId: ids[0], basisPoints: 5000 }, { memberId: ids[1], basisPoints: 5000 }] };
  const edited = updateRecurring(paid, { requestId: 'e', id: template.id, baseVersion: 1, name: 'Wi-Fi', frequency: 'monthly', participants: ids.slice(0, 2), split: rule, actorId: ids[1], on: '2026-12-10' });
  validateState(edited);
  assert.equal(edited.recurring[0].since, '2026-12-10');
  assert.deepEqual(edited.expenses.at(-1), paid.expenses.at(-1), 'the saved December expense is untouched');
  assert.deepEqual(dueOccurrences(edited, '2026-12-10'), [], 'November, before the edit, no longer waits');
  const january = dueOccurrences(edited, '2027-01-05')[0];
  assert.equal(january.dueDate, '2027-01-01');
  assert.deepEqual(january.draft.participants, ids.slice(0, 2));
  assert.deepEqual([january.draft.method, january.draft.split], ['percent', rule]);
  assert.throws(() => updateRecurring(edited, { requestId: 'e2', id: template.id, baseVersion: 1, name: 'Wi-Fi', frequency: 'weekly', participants: ids, actorId: ids[1] }), /changed/);
  assert.throws(() => updateRecurring(edited, { requestId: 'e3', id: template.id, baseVersion: 2, name: 'Wi-Fi', frequency: 'monthly', participants: ids, split: { method: 'exact', entries: [{ memberId: ids[0], amount: 100 }] }, actorId: ids[1] }), /equal, percentages or shares/);
  assert.throws(() => updateRecurring(edited, { requestId: 'e4', id: template.id, baseVersion: 2, name: 'Wi-Fi', frequency: 'monthly', participants: ids, split: rule, actorId: ids[1] }), /exactly the chosen people/);
});

test('only someone in the group changes its recurring expenses, and saved templates are checked', () => {
  const { state, group, ids, template } = wifi();
  assert.throws(() => commitRecurring(state, { requestId: 'x', groupId: group.id, name: 'Rent', frequency: 'monthly', startDate: '2026-12-01', participants: ids, actorId: 'priya' }), /Choose who’s adding/);
  assert.throws(() => setPaused(state, { requestId: 'y', id: template.id, paused: true, actorId: null }), /Choose who’s adding/);
  assert.throws(() => commitRecurring(state, { requestId: 'z', groupId: group.id, name: '  ', frequency: 'monthly', startDate: '2026-12-01', participants: ids, actorId: ids[0] }), /invalid/);
  assert.throws(() => commitRecurring(state, { requestId: 'z', groupId: group.id, name: 'Rent', frequency: 'daily', startDate: '2026-12-01', participants: ids, actorId: ids[0] }), /invalid/);
  for (const bad of [{ participants: ['priya'] }, { frequency: 'yearly' }, { skips: ['nope'] }, { split: null }, { since: '2026-10-01' }, { amount: undefined, paused: 'no' }])
    assert.throws(() => validateState({ ...state, recurring: [{ ...template, ...bad }] }), /recurring expenses are invalid/, JSON.stringify(bad));
  assert.throws(() => validateState({ ...state, recurring: [template, template] }), /invalid/);
  assert.throws(() => validateState({ ...state, recurring: {} }), /invalid/);
});

test('members added since the template was saved flag the draft for a review of the split', () => {
  const { state, group } = wifi();
  const grown = commitMembers(state, { requestId: 'm', groupId: group.id, baseVersion: group.version ?? 1, memberNames: ['Neha Gupta'] });
  validateState(grown);
  assert.equal(dueOccurrences(grown, '2026-12-10')[1].review, true);
  const f = voice(grown, grown.groups.at(-1), dueOccurrences(grown, '2026-12-10').slice(-1));
  f.submit('Shivam paid ₹1,200 for Wi-Fi');
  assert.equal(f.phase, 'preview');
  assert.match(f.detail, /Members changed since this was set up/);
});

test('names match whole words, ignoring punctuation and spacing (Wi-Fi, wifi, wi fi)', () => {
  for (const said of ['Shivam paid 1200 for Wi-Fi', 'wifi ka bill', 'WI FI 1200', 'Shivam ne wifi ke 1200 diye']) assert.ok(mentions(said, 'Wi-Fi'), said);
  for (const said of ['Shivam paid 1200 for dinner', 'wifinder subscription', 'fi wi']) assert.ok(!mentions(said, 'Wi-Fi'), said);
  assert.ok(mentions('rent for December', 'Flat rent') === false && mentions('flat ka rent', 'Flat rent'));
});

test('voice: “Shivam paid ₹1,200 for Wi-Fi” fills the waiting draft and goes to the usual preview, without AI', () => {
  const { state, group, ids } = wifi();
  const due = dueOccurrences(state, '2026-12-10').slice(-1), f = voice(state, group, due);
  assert.equal(f.canInterpret('Shivam paid ₹1,200 for Wi-Fi'), false, 'a named recurring draft is filled by the rules, not the AI');
  assert.deepEqual(f.submit('Shivam paid ₹1,200 for Wi-Fi'), { preview: true });
  assert.deepEqual([f.draft.amount, f.draft.paidById, f.draft.description, f.draft.date, f.draft.requestId], [120000, ids[0], 'Wi-Fi', '2026-12-01', due[0].draft.requestId]);
  assert.deepEqual(f.draft.participants, ids);
  assert.match(f.detail, /Recurring “Wi-Fi” due 2026-12-01/);
  // Nothing is saved until the usual confirmation.
  assert.equal(state.expenses.some(e => e.id === due[0].draft.requestId), false);
});

test('voice: the draft asks one short question for what is missing, in Hindi too', () => {
  const { state, group, ids } = wifi();
  const due = dueOccurrences(state, '2026-12-10').slice(-1);
  const en = voice(state, group, due);en.prefillRecurring(due[0]);
  assert.equal(en.message, 'Wi-Fi: who paid, and how much?');
  en.submit('1200');
  assert.equal(en.session.field, 'payer');
  en.submit('Shivam Rao');
  assert.equal(en.phase, 'preview');
  const hi = voice(state, group, due, 'hi');hi.prefillRecurring(due[0]);
  assert.equal(hi.message, 'Wi-Fi: किसने दिए और कितने?');
  hi.submit('Shivam ne 1200 diye');
  assert.deepEqual([hi.phase, hi.draft.amount, hi.draft.paidById], ['preview', 120000, ids[0]]);
});

test('voice: two waiting dates for the same name ask which one; nothing is guessed', () => {
  const { state, group, ids } = wifi();
  const f = voice(state, group, dueOccurrences(state, '2026-12-10'));
  assert.deepEqual(f.submit('Shivam paid 1200 for wifi'), {});
  assert.equal(f.message, 'Which Wi-Fi?');
  assert.deepEqual(f.choices.map(c => c.label), ['Wi-Fi · due 2026-11-01', 'Wi-Fi · due 2026-12-01']);
  assert.equal(f.draft, undefined);
  assert.deepEqual(f.choose('__recurring:0'), { preview: true });
  assert.deepEqual([f.draft.date, f.draft.amount, f.draft.paidById], ['2026-11-01', 120000, ids[0]]);
});

test('words that name no waiting draft start an ordinary expense', () => {
  const { state, group } = wifi();
  const f = voice(state, group, dueOccurrences(state, '2026-12-10'));
  f.submit('Shivam paid 300 for chai, split equally between everyone');
  assert.notEqual(f.draft?.requestId?.startsWith('rec-'), true);
});

test('the change history records recurring templates and notices a changed one', async () => {
  const { state: before } = flat();
  const { state: after } = wifi();
  const sealed = await sealChain(before, after, { kind: 'recurring', now: Date.UTC(2026, 11, 10) });
  assert.ok(sealed.chain.at(-1).items.some(item => item.id === 'r:rec-w'));
  assert.equal((await verifyChain(sealed)).status, 'ok');
  const tampered = { ...sealed, recurring: [{ ...sealed.recurring[0], participants: sealed.recurring[0].participants.slice(0, 2) }] };
  const report = await verifyChain(tampered);
  assert.equal(report.status, 'broken');
  assert.ok(report.problems.includes('changed:r:rec-w'));
});
