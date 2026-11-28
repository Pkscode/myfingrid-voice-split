import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addMemberNames} from '../public/member-entry.js';
import {commitGroup,seedState} from '../public/domain.js';

test('member entry accepts commas, pasted lines, Hindi and full names without splitting spaces',()=>{
  assert.deepEqual(addMemberNames([], 'Priyansh, piyush, shivam'),['Priyansh','piyush','shivam']);
  assert.deepEqual(addMemberNames(['Priya'],' Rahul  Sharma\r\nराहुल सिंह\n, ,'),['Priya','Rahul Sharma','राहुल सिंह']);
  assert.deepEqual(addMemberNames(['Priya'],'  '),['Priya']);
});
test('invalid additions preserve the existing list and enforce group limits',()=>{
  const names=['Priya'];
  for(const text of ['priya','Ｐｒｉｙａ','Me','Everyone','x'.repeat(61)])assert.throws(()=>addMemberNames(names,text));
  assert.deepEqual(names,['Priya']);
  const twenty=addMemberNames([],Array.from({length:20},(_,i)=>`Member ${i}`).join(','));
  assert.equal(twenty.length,20);assert.throws(()=>addMemberNames(twenty,'Another member'));
});
test('pending typed names join chips before group creation with stable stored names',()=>{
  const members=addMemberNames(['Priya'],'Rahul Sharma, Rahul Singh');
  const next=commitGroup(seedState(),{requestId:'chips',name:'Weekend',memberNames:members});
  assert.deepEqual(next.groups.at(-1).members.map(m=>m.name),members);
  assert.throws(()=>commitGroup(seedState(),{requestId:'single',name:'Weekend',memberNames:addMemberNames([],'Priya')}));
});
