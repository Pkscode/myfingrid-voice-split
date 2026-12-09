// Owner report (9 December 2026): “₹500 ka add karna hai Piyush naam se khane ke liye” saved the description
// “ka add karna hai Piyush naam se khane” and asked who paid. “X naam se” now names the payer, and the description is
// the purpose (“khane”), word for word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceFlow, begin } from '../public/conversation.js';
import { validateDraft } from '../public/domain.js';

const group = { id: 'blr', name: 'Blr trip', version: 1, members: [{ id: 'piyush', name: 'Piyush' }, { id: 'tyagi', name: 'Tyagi' }, { id: 'rahul-s', name: 'Rahul Sharma' }, { id: 'neha', name: 'Neha' }] };
const groups = [group];
const read = (text, language = 'hinglish') => begin(text, 'blr', groups, 'naam', null, 'neha', language);
const fields = s => ({ amount: s.draft.amount, description: s.draft.description, payer: s.draft.paidById ?? s.draft._payer ?? null });

test('reported sentence: Piyush paid ₹500 for khane; the next question is who shares it', () => {
  const s = read('₹500 ka add karna hai Piyush Naam Se khane ke liye');
  assert.deepEqual(fields(s), { amount: 50000, description: 'khane', payer: 'piyush' });
  assert.equal(s.field, 'participants');
  const f = new VoiceFlow({ groups, groupId: 'blr', actors: new Map([['blr', 'neha']]), requestId: 'naam-flow', language: 'hinglish' });
  f.submit('₹500 ka add karna hai Piyush Naam Se khane ke liye, Piyush aur Tyagi ke beech barabar');
  assert.equal(f.phase, 'preview', `${f.message} ${f.detail}`);
  assert.equal(f.session.draft.description, 'khane');
  assert.deepEqual(validateDraft(f.session.draft, groups).map(x => [x.memberId, x.amount]), [['piyush', 25000], ['tyagi', 25000]]);
});

test('other ways of saying it: ke naam se/par/pe, a two-word name, and “mere/apne naam se” for the speaker', () => {
  for (const [text, expected] of [
    ['Piyush ke naam se 500 rupaye add karo khane ke liye', { amount: 50000, description: 'khane', payer: 'piyush' }],
    ['Tyagi ke naam par ₹1200 ka kharcha jodo petrol ke liye', { amount: 120000, description: 'petrol', payer: 'tyagi' }],
    ['Rahul Sharma ke naam pe 800 rupaye dinner ke liye add kar do', { amount: 80000, description: 'dinner', payer: 'rahul-s' }],
    ['mere naam se 300 rupaye chai ke liye', { amount: 30000, description: 'chai', payer: 'neha' }],
    ['apne naam se ₹300 nashte ke liye', { amount: 30000, description: 'nashte', payer: 'neha' }],
  ]) assert.deepEqual(fields(read(text)), expected, text);
});

test('an unknown name or no name is asked, never guessed; the description stays clean', () => {
  const unknown = read('₹500 Mohan naam se khane ke liye');
  assert.equal(unknown.field, 'payer');
  assert.equal(unknown.detail, 'Mohan', 'the payer question shows the heard name');
  assert.equal(unknown.draft.description, 'khane');
  const none = read('₹500 ka add karna hai naam se khane ke liye');
  assert.equal(none.field, 'payer');
  assert.equal(none.draft._payer ?? null, null);
  assert.equal(none.draft.description, 'khane');
  // Devanagari stays Devanagari (Hindi mode): the purpose is clean, and a Devanagari name is asked like any other.
  const hindi = read('₹500 का ऐड करना है पीयूष नाम से खाने के लिए', 'hi');
  assert.deepEqual([hindi.draft.description, hindi.draft._payer, hindi.field], ['खाने', 'पीयूष', 'payer']);
});

test('descriptions and between-lists around “ke liye,” keep their own words', () => {
  for (const [text, description, names] of [
    ['₹500 ka add karna hai khane ke liye, Piyush aur Tyagi ke beech barabar', 'khane', ['Piyush', 'Tyagi']],
    ['₹500 ka add karna hai, Piyush aur Tyagi ke beech barabar', '', ['Piyush', 'Tyagi']],
    ['Piyush, Tyagi aur Neha ke beech barabar ₹900 khane ke liye', 'khane', ['Piyush', 'Tyagi', 'Neha']],
    ['Maine 500 rupaye pizza, coke ke liye diye', 'pizza, coke', null],
    ['Maine 150 rupaye chai ke liye diye. Rahul Sharma aur me ke beech barabar baanto.', 'chai', null],
  ]) {
    const s = read(text);
    assert.equal(s.draft.description, description, text);
    if (names) assert.deepEqual(s.draft._names, names, text);
  }
});
