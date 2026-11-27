import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedState, balances, simplifyBalances, commitDraft } from '../public/domain.js';

function assertPlan(state, groupId) {
  const before=structuredClone(state);
  const nets=balances(state,groupId);
  const remaining=new Map(nets.map(m=>[m.id,BigInt(m.net)]));
  const plan=simplifyBalances(state,groupId);
  for(const payment of plan) {
    assert.ok(Number.isSafeInteger(payment.amount)&&payment.amount>0);
    assert.notEqual(payment.fromId,payment.toId);
    assert.ok(remaining.has(payment.fromId)&&remaining.has(payment.toId));
    assert.ok(nets.find(m=>m.id===payment.fromId).net<0);
    assert.ok(nets.find(m=>m.id===payment.toId).net>0);
    remaining.set(payment.fromId,remaining.get(payment.fromId)+BigInt(payment.amount));
    remaining.set(payment.toId,remaining.get(payment.toId)-BigInt(payment.amount));
  }
  assert.ok([...remaining.values()].every(value=>value===0n));
  assert.ok(plan.length<=Math.max(0,nets.filter(m=>m.net!==0).length-1));
  assert.deepEqual(plan,simplifyBalances(state,groupId));
  assert.deepEqual(state,before);
  return plan;
}
test('sample plans settle every member exactly and stay within their group',()=>{
  const state=seedState();
  for(const group of state.groups)assertPlan(state,group.id);
  assert.deepEqual(simplifyBalances(state,'trip'),[
    {fromId:'you',toId:'asha',amount:30000},
    {fromId:'kabir',toId:'asha',amount:30000},
  ]);
  assert.throws(()=>simplifyBalances(state,'unknown'));
});
test('a payment chain becomes one payment without changing original expenses',()=>{
  const state=seedState();state.expenses=[];
  for(const [i,payer,participant] of [[0,'you','priya'],[1,'priya','rahul-s']])state.expenses.push({id:`chain-${i}`,groupId:'flat',amount:101,paidById:payer,shares:[{memberId:participant,amount:101}]});
  assert.deepEqual(assertPlan(state,'flat'),[{fromId:'rahul-s',toId:'you',amount:101}]);
  assert.deepEqual(assertPlan(state,'studio'),[]);
});
test('opposite expenses cancel and zero balances require no payments',()=>{
  const state=seedState();state.expenses=[];
  for(const [payer,participant] of [['you','priya'],['priya','you']])state.expenses.push({groupId:'flat',amount:1,paidById:payer,shares:[{memberId:participant,amount:1}]});
  assert.deepEqual(assertPlan(state,'flat'),[]);
});
test('2000 varied ledgers preserve exact paise after additions and corrections',()=>{
  let random=451;const next=()=>{random=(Math.imul(random,1664525)+1013904223)>>>0;return random;};
  for(let i=0;i<2000;i++) {
    let state=seedState();state.expenses=[];
    for(let j=0;j<8;j++) {
      const group=state.groups[next()%3];
      const participants=group.members.filter(()=>next()%3!==0).map(m=>m.id);
      if(!participants.length)participants.push(group.me);
      state=commitDraft(state,{requestId:`${i}-${j}`,groupId:group.id,description:'Example',amount:next()%100001+1,paidById:group.members[next()%group.members.length].id,participants,date:'2026-11-27'});
    }
    const expense=state.expenses[0];
    state=commitDraft(state,{...expense,editId:expense.id,baseVersion:expense.version,requestId:`edit-${i}`,amount:1});
    for(const group of state.groups)assertPlan(state,group.id);
  }
});
test('balance accumulation rejects unsafe totals instead of silently losing paise',()=>{
  const state=seedState();state.expenses=[
    {groupId:'flat',amount:Number.MAX_SAFE_INTEGER,paidById:'you',shares:[{memberId:'priya',amount:Number.MAX_SAFE_INTEGER}]},
    {groupId:'flat',amount:1,paidById:'you',shares:[{memberId:'priya',amount:1}]},
  ];
  assert.throws(()=>balances(state,'flat'),/safe|limit/i);
});

test('unbalanced input is rejected instead of presenting an incomplete plan',()=>{
  const state=seedState();state.expenses[0].shares[0].amount--;
  assert.throws(()=>simplifyBalances(state,'flat'),/sum to zero/);
});
