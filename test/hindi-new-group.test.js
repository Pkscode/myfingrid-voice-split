import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceFlow,workspaceIntent,commitWorkspaceExpense} from '../public/workspace-voice.js';
import {seedState,validateState,validateDraft} from '../public/domain.js';
import {prepareWords} from '../public/auto-language.js';
const fixture=(state=seedState())=>new WorkspaceFlow({state,groups:state.groups,groupId:'flat',actors:new Map(),requestId:'hindi-group'});
// Spoken Hindi as the app shows it (romanized), from an owner's report: a new group whose name and members follow the verb.
const spoken='ek nayaa group banegaa bengaluru ka aur usamen mera aur tyaagi ka phlaait buking aid hogaa jisamen tyaagi ka ₹9000 thaa aur mera ₹11000 total ₹20000 hamaaraa thaa trip ka kharchaa';

test('“naya group banega X ka” starts a new group instead of asking which existing group',()=>{
  const intent=workspaceIntent(spoken);
  assert.equal(intent.kind,'group');assert.equal(intent.name,'bengaluru');assert.equal(intent.names,'mera aur tyaagi');
  // “mera aur tyaagi ka …” is also who the expense is for, so those words stay in the expense.
  assert.match(intent.expenseText,/^mera aur tyaagi ka phlaait buking .* ₹20000 .*kharchaa$/u);
  const f=fixture();f.submit(spoken);
  assert.equal(f.mode,'group');assert.notEqual(f.mode,'target');assert.equal(f.operation.name,'bengaluru');
  // “mera” is the speaker, not a name: the app asks for real names and saves nothing.
  assert.equal(f.actionField,'members');assert.equal(f.detail,'Use member names instead of I, me, you or everyone.');assert.equal(f.ledger.groups.length,3);
});

test('after real names, the same words become the new group’s first expense, saved together once',()=>{
  const f=fixture();f.submit(spoken);f.submit('Piyush aur Tyagi');
  assert.equal(f.phase,'identity');assert.deepEqual(f.choices.map(c=>c.label),['Piyush','Tyagi']);
  f.choose(f.choices[0].value);
  // The rule parser hears several amounts and no payer, so it asks; it never picks a total or payer itself.
  assert.equal(f.session.field,'amount');f.submit('20000');assert.equal(f.session.field,'payer');f.submit('maine');
  f.submit('Tyagi 9000 dega, baaki main');assert.equal(f.phase,'preview',f.detail);
  const [piyush,tyagi]=f.group.members.map(m=>m.id);
  assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>[s.memberId,s.amount]),[[tyagi,900000],[piyush,1100000]]);
  assert.equal(f.ledger.groups.length,3);
  const action=f.submit('confirm expense');assert.equal(action.save,true);
  const next=commitWorkspaceExpense(f.ledger,f.operation,action.draft);validateState(next);
  assert.equal(next.groups.at(-1).name,'bengaluru');assert.deepEqual(next.groups.at(-1).members.map(m=>m.name),['Piyush','Tyagi']);
  assert.equal(next.expenses.at(-1).amount,2000000);assert.equal(next.expenses.at(-1).paidById,piyush);
});

test('Hindi and Hinglish new-group wording in other tenses and orders',()=>{
  const cases=[
    ['naya group banana hai',{name:'',names:'',expenseText:''}],
    ['Bengaluru trip ka naya group banao, usme Piyush aur Tyagi honge. Piyush ne 20000 flight ke liye diye',{name:'Bengaluru trip',names:'Piyush aur Tyagi',expenseText:'Piyush ne 20000 flight ke liye diye'}],
    ['ek naya group banega Goa ka. Priya aur Rahul Sharma ko add karo.',{name:'Goa',names:'Priya aur Rahul Sharma ko add karo',expenseText:''}],
    ['Goa trip naam ka group banao. Priya, Rahul Sharma aur Rahul Singh ko add karo.',{name:'Goa trip',names:'Priya, Rahul Sharma aur Rahul Singh ko add karo',expenseText:''}],
  ];
  for(const [text,expected] of cases)assert.deepEqual(workspaceIntent(text),{kind:'group',...expected},text);
  // Spoken Devanagari reaches the parser in Latin letters and gives the same preview.
  const words=prepareWords('नया ग्रुप बनेगा बेंगलुरु का और उसमें प्रिया और राहुल शर्मा होंगे',{spoken:true});
  const f=fixture();f.submit(words.text);assert.equal(f.phase,'preview',f.detail);assert.equal(f.operation.name,'bengaluru');assert.deepEqual(f.operation.memberNames,['Priya','Rahul Sharma']);
  // Group words without a “make” verb stay ordinary expenses.
  for(const text of ['Goa weekend group mein 500 diye','group ka kharcha 500 Rahul Sharma ne diya'])assert.equal(workspaceIntent(text).kind,'expense',text);
});

test('the which-group question offers New group, which keeps the expense for the new group',()=>{
  for(const pick of [f=>f.choose('new-group'),f=>f.submit('naya group')]){
    const f=fixture();f.submit('Rahul Sharma ne 900 rupaye dinner ke liye diye');
    assert.equal(f.mode,'target');assert.equal(f.choices.at(-1).label,'New group');assert.match(f.message,/New group/u);
    pick(f);assert.equal(f.actionField,'name');
    f.submit('Weekend Bengaluru');assert.equal(f.actionField,'members');
    f.submit('Rahul Sharma aur Tyagi');assert.equal(f.phase,'preview',f.detail);assert.equal(f.ledger.groups.length,3);
    assert.equal(f.draft.amount,90000);assert.equal(f.draft.description,'dinner');assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[45000,45000]);
  }
  // Adding members needs an existing group, so there is no New group there.
  const members=fixture();members.submit('Add Asha Rao to Unknown group');assert.equal(members.mode,'target');assert.ok(!members.choices.some(c=>c.label==='New group'));
  assert.equal(members.message,'Which group?');
});
