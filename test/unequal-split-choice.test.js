// Owner report (9 December 2026): “Kya barabar baantna hai?” offered only “Split equally”, with no way to split
// unequally. The question now offers every way to split, and the unequal ones ask for the numbers with an example.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceFlow, begin, answer } from '../public/conversation.js';
import { validateDraft } from '../public/domain.js';

const group = { id: 'blr', name: 'Blr trip', version: 1, members: [{ id: 'piyush', name: 'Piyush' }, { id: 'tyagi', name: 'Tyagi' }, { id: 'neha', name: 'Neha' }] };
const groups = [group];
const flow = (language = 'hinglish') => new VoiceFlow({ groups, groupId: 'blr', actors: new Map([['blr', 'piyush']]), requestId: 'unequal', language });
const shares = draft => Object.fromEntries(validateDraft(draft, groups).map(s => [s.memberId, s.amount]));
// The reported words, then the payer and the people, up to the split question.
function atSplitQuestion(people = 'Piyush aur Tyagi', language = 'hinglish') {
  const f = flow(language);
  f.submit('₹500 ka add karna hai Piyush Naam Se khane ke liye');
  f.choose('piyush');
  f.submit(people);
  assert.equal(f.session.field, 'method');
  return f;
}

test('the split question offers every way to split, in the speaker’s language', () => {
  assert.deepEqual(atSplitQuestion().choices.map(c => c.label), ['Barabar baanto', 'Alag-alag rakam', 'Percentage se', 'Hisson se']);
  assert.deepEqual(atSplitQuestion('Piyush and Tyagi', 'en').choices.map(c => c.label), ['Split equally', 'Unequal amounts', 'By percentage', 'By shares']);
});

test('reported case: Unequal amounts → “Tyagi 200, Piyush 300” → exact preview', () => {
  const f = atSplitQuestion();
  f.choose('__method:exact');
  assert.equal(f.session.field, 'unequal');
  assert.equal(f.message, 'Har kisi ko kitna dena hai? Har naam ke saath rakam boliye.');
  assert.equal(f.detail, 'Jaise “Tyagi ₹200, Piyush baaki”.', 'an example with this expense’s people, the payer last');
  assert.deepEqual(f.choices.map(c => c.value), ['equally', '__method:percent', '__method:shares'], 'other ways stay one tap away');
  assert.deepEqual(f.submit('Tyagi 200, Piyush 300'), { preview: true });
  assert.deepEqual(shares(f.session.draft), { piyush: 30000, tyagi: 20000 });
  assert.equal(f.session.draft.split.method, 'exact');
});

test('short replies for amounts, percentages and shares add up to the paisa', () => {
  const cases = [
    ['__method:exact', 'Tyagi 150, Neha 100, Piyush baaki', { piyush: 25000, tyagi: 15000, neha: 10000 }],
    ['__method:exact', 'Tyagi ka 200, Neha ₹50 aur Piyush the rest', { piyush: 25000, tyagi: 20000, neha: 5000 }],
    ['__method:percent', 'Piyush 50, Tyagi 30, Neha 20', { piyush: 25000, tyagi: 15000, neha: 10000 }],
    ['__method:percent', 'Piyush 33.33%, Tyagi 33.33%, Neha the rest', { piyush: 16665, tyagi: 16665, neha: 16670 }],
    ['__method:shares', 'Tyagi 2, Neha 1, Piyush 1', { piyush: 12500, tyagi: 25000, neha: 12500 }],
    ['__method:exact', 'equally', { piyush: 16668, tyagi: 16666, neha: 16666 }],
  ];
  for (const [way, reply, expected] of cases) {
    const f = atSplitQuestion('everyone');
    f.choose(way);
    assert.deepEqual(f.submit(reply), { preview: true }, `${reply}: ${f.message} ${f.detail}`);
    const got = shares(f.session.draft);
    assert.deepEqual(got, expected, reply);
    assert.equal(Object.values(got).reduce((a, b) => a + b, 0), 50000);
  }
});

test('an unclear reply asks again with the example; amounts that don’t add up get the usual fix', () => {
  const f = atSplitQuestion('everyone');
  f.choose('__method:exact');
  assert.deepEqual(f.submit('hmm pata nahi'), {});
  assert.equal(f.session.field, 'unequal');
  assert.equal(f.detail, 'Har naam ke saath uska hissa boliye. Jaise “Tyagi ₹150, Neha ₹50, Piyush baaki”.');
  const g = atSplitQuestion();
  g.choose('__method:exact');
  g.submit('Tyagi 200, Piyush 200');
  assert.equal(g.session.field, 'split');
  assert.match(g.detail, /₹400 of ₹500 is assigned/u);
});

test('the method buttons work only where they are offered, and worded replies pass through unchanged', () => {
  let s = begin('I paid 2000 for dinner', 'blr', groups, 'r', null, 'piyush', 'en');
  assert.equal(s.field, 'participants');
  assert.equal(answer(s, '__method:exact', groups, 'en').field, 'participants', 'a typed look-alike is ignored');
  s = answer(s, 'Tyagi and Piyush', groups, 'en');
  s = answer(s, '__method:exact', groups, 'en');
  assert.equal(s.detail, 'For example “Tyagi ₹800, Piyush the rest”.');
  s = answer(s, 'Tyagi owes 1,200 and Piyush the rest', groups, 'en');
  assert.equal(s.ready, true);
  assert.deepEqual(shares(s.draft), { tyagi: 120000, piyush: 80000 });
});
