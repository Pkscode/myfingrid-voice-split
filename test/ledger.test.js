import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedState, splitEqual, validateDraft, validateState, commitDraft, balances, today, MAX_AMOUNT } from '../public/domain.js';
import { parseMoney } from '../public/numbers.js';
import { load, persist, reset, STORAGE_KEY } from '../public/storage.js';

const draft = (overrides = {}) => ({ groupId: 'flat', description: 'Tea', amount: 100, paidById: 'you', participants: ['you','priya','rahul-s'], date: '2026-11-27', requestId: 'request-a', ...overrides });
function storage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key,value) => values.set(key,value) };
}
test('amounts use exact integer paise and reject fractional, invalid and oversized input', () => {
  for (const [text, expected] of [['0.01',1],['1,23,456.78',12345678],['10000000',MAX_AMOUNT]]) assert.equal(parseMoney(text),expected);
  for (const text of ['0','-1','₹ -1','INR -1','12.345','1,2,3','10000000.01','Infinity']) assert.throws(()=>parseMoney(text));
  for (const amount of [0,-1,1.5,NaN,Infinity,MAX_AMOUNT+1]) assert.throws(()=>splitEqual(amount,['you'],'you'));
});
test('equal shares conserve every paise, including totals smaller than participant count', () => {
  for (let amount=1;amount<=100;amount++) {
    const shares=splitEqual(amount,['you','priya','rahul-s'],'priya');
    assert.equal(shares.reduce((sum,s)=>sum+s.amount,0),amount);
    assert.ok(shares.every(s=>Number.isSafeInteger(s.amount)&&s.amount>=0));
    assert.deepEqual(shares,splitEqual(amount,['you','priya','rahul-s'],'priya'));
  }
  assert.deepEqual(splitEqual(2,['you','priya','rahul-s'],'outside').map(s=>s.amount),[2,0,0]);
});
test('group, payer, participants, description and real calendar dates are mandatory', () => {
  for (const bad of [{groupId:'missing'},{paidById:'meera'},{participants:[]},{participants:['you','you']},{participants:['meera']},{description:' '},{description:'x'.repeat(121)},{date:'2026-02-29'},{date:'2026-13-01'}]) assert.throws(()=>validateDraft(draft(bad),seedState().groups));
  assert.equal(today(new Date('2026-11-26T19:00:00Z')),'2026-11-27');
  assert.doesNotThrow(()=>validateDraft(draft({date:'2024-02-29',participants:['priya']}),seedState().groups));
});
test('commit is immutable, group-scoped and idempotent', () => {
  const old=seedState(), original=structuredClone(old);
  const next=commitDraft(old,draft());
  assert.deepEqual(old,original);
  assert.equal(next.expenses.length,old.expenses.length+1);
  assert.deepEqual(balances(next,'studio'),balances(old,'studio'));
  assert.deepEqual(balances(next,'trip'),balances(old,'trip'));
  assert.equal(balances(next,'flat').reduce((sum,m)=>sum+m.net,0),0);
  assert.strictEqual(commitDraft(next,draft()),next);
  assert.throws(()=>commitDraft(old,draft({requestId:'sample-0'})));
});
test('corrections replace once and reject stale/cross-group edits', () => {
  const old=seedState();
  const edit=draft({editId:'sample-0',baseVersion:1,requestId:'edit-a',amount:200});
  const next=commitDraft(old,edit);
  assert.equal(next.expenses.length,old.expenses.length);
  assert.equal(next.expenses[0].amount,200);
  assert.equal(next.expenses[0].version,2);
  assert.strictEqual(commitDraft(next,edit),next);
  assert.throws(()=>commitDraft(next,{...edit,requestId:'edit-b'}));
  assert.throws(()=>commitDraft(old,{...edit,groupId:'studio',paidById:'meera',participants:['meera']}));
});
test('schema validation rejects corrupt records, duplicate IDs and broken shares', () => {
  const old=seedState();
  for (const mutate of [s=>s.expenses.push(s.expenses[0]),s=>s.expenses[0].shares[0].amount++,s=>s.groups[0].members[0].name='Unknown',s=>s.applied.push('x','x'),s=>s.expenses[0].participants=null]) {
    const bad=structuredClone(old);mutate(bad);assert.throws(()=>validateState(bad));
  }
});
test('storage reloads confirmed data; previews and cancellation do not write', () => {
  const db=storage();
  const loaded=load(db);commitDraft(loaded.state,draft());
  assert.equal(db.getItem(STORAGE_KEY),null);
  const next=commitDraft(loaded.state,draft());
  const raw=persist(db,next,loaded.raw);
  assert.equal(raw,db.getItem(STORAGE_KEY));assert.deepEqual(load(db).state,next);
});
test('corrupt or unavailable storage is preserved and blocks saves', () => {
  const db=storage();db.setItem(STORAGE_KEY,'{broken');
  const opened=load(db);assert.ok(opened.error);assert.equal(opened.recoveryRaw,'{broken');
  assert.throws(()=>persist(db,seedState(),opened.raw));assert.equal(db.getItem(STORAGE_KEY),'{broken');
  const denied={getItem(){throw Error('denied');}};
  assert.ok(load(denied).error);assert.throws(()=>persist(denied,seedState(),null));
});
test('quota failures and another tab changes leave persisted data unchanged', () => {
  const db=storage(),state=seedState();const original=persist(db,state,null);
  const next=commitDraft(state,draft());
  const full={getItem:db.getItem,setItem(){throw Error('quota');}};
  assert.throws(()=>persist(full,next,original),/Could not save/);assert.equal(db.getItem(STORAGE_KEY),original);
  db.setItem(STORAGE_KEY,JSON.stringify({...state,revision:1}));const changed=db.getItem(STORAGE_KEY);
  assert.throws(()=>persist(db,next,original),/another tab/);assert.equal(db.getItem(STORAGE_KEY),changed);
});

test('reset requires a current snapshot, preserves other apps and can recover corrupt data', () => {
  const db=storage();db.setItem('other-app','untouched');db.setItem(STORAGE_KEY,'broken');
  assert.equal(load(db).recoveryRaw,'broken');
  assert.throws(()=>reset(db,'stale'));assert.equal(db.getItem(STORAGE_KEY),'broken');
  const result=reset(db,'broken');assert.equal(result.state.expenses.length,4);
  assert.equal(db.getItem('other-app'),'untouched');assert.equal(load(db).error,null);
  const original=db.getItem(STORAGE_KEY);
  const denied={getItem:db.getItem,setItem(){throw Error('quota');}};
  assert.throws(()=>reset(denied,original));assert.equal(db.getItem(STORAGE_KEY),original);
});

test('failed correction retains the old expense and request can retry without duplication', () => {
  const db=storage(), old=seedState(),raw=persist(db,old,null);
  const correction=draft({editId:'sample-0',baseVersion:1,requestId:'correction-retry',amount:999});
  const next=commitDraft(old,correction);
  assert.throws(()=>persist({getItem:db.getItem,setItem(){throw Error('denied');}},next,raw));
  assert.deepEqual(load(db).state,old);
  persist(db,next,raw);assert.strictEqual(commitDraft(next,correction),next);
  assert.equal(load(db).state.expenses.length,old.expenses.length);
});
