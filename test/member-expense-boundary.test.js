import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceFlow,workspaceIntent,commitWorkspaceExpense} from '../public/workspace-voice.js';
import {seedState,validateState,validateDraft} from '../public/domain.js';
import {amountIn,numericAmounts} from '../public/numbers.js';
const words='I want to create a group named test with members including Priyansh and Piyush and Shivam and need to add a transaction by Priyansh rupees 900 for dinner that is to be spread equal';
const fixture=()=>{const state=seedState();return new WorkspaceFlow({state,groups:state.groups,groupId:'flat',requestId:'member-boundary',actors:new Map()});};
test('complete owner transcript separates all three member names from the dinner transaction',()=>{
 const intent=workspaceIntent(words);assert.equal(intent.kind,'group');assert.equal(intent.name,'test');assert.equal(intent.names,'Priyansh and Piyush and Shivam');assert.match(intent.expenseText,/^add a transaction/);
 const f=fixture();assert.equal(f.submit(words).preview,true);assert.equal(f.phase,'preview',f.detail);assert.deepEqual(f.operation.memberNames,['Priyansh','Piyush','Shivam']);assert.equal(f.draft.amount,90000);assert.equal(f.draft.description,'dinner');assert.equal(f.draft.paidById,f.group.members[0].id);assert.equal(f.draft.actorId,undefined);assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[30000,30000,30000]);assert.equal(f.ledger.groups.length,3);
 const action=f.confirmPreview(words),next=commitWorkspaceExpense(f.ledger,f.operation,action.draft);validateState(next);assert.equal(next.groups.at(-1).members.length,3);assert.equal(next.expenses.at(-1).description,'dinner');assert.strictEqual(commitWorkspaceExpense(next,f.operation,action.draft),next);
});
test('owner transcript retains its members through low-confidence review and correction',()=>{
 const f=fixture();f.receiveSpeech(words,null,f.ticket());assert.equal(f.pending.previewed,true);assert.equal(f.operation.memberNames.length,3);assert.equal(f.submit('yes').save,undefined);assert.equal(f.confirmPreview(words).save,true);
 const g=fixture();g.submit('Create a group named test with Priyansh and Piyush and Shivam and 900 rupees for dinner');assert.notEqual(g.phase,'preview');assert.equal(g.submitTranscript(words).preview,true);assert.equal(g.operation.memberNames.length,3);
});
test('member and transaction boundary variants preserve full names and explicit subsets',()=>{
 for(const start of ['need to add','want to add','we need to add','I want to add','add']){const f=fixture();f.submit(words.replace('need to add',start));assert.equal(f.phase,'preview',start+' '+f.detail);assert.equal(f.operation.memberNames.length,3);assert.equal(f.draft.actorId,undefined);}
 const personal=fixture();personal.submit(words.replace('by Priyansh rupees','by me rupees'));assert.equal(personal.phase,'identity');personal.selectIdentity(personal.group.members[2].id,true);assert.equal(personal.phase,'preview');assert.equal(personal.draft.paidById,personal.group.members[2].id);
 const f=fixture();f.submit(words.replace('Priyansh and Piyush and Shivam','Priyansh Tyagi, Piyush Sharma and Shivam Singh').replace('by Priyansh rupees','by Priyansh Tyagi rupees')+' between Priyansh Tyagi and Shivam Singh');assert.equal(f.phase,'preview',f.detail);assert.deepEqual(f.operation.memberNames,['Priyansh Tyagi','Piyush Sharma','Shivam Singh']);assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[45000,45000]);
});
test('currency-first amounts use exact paise and do not hide ambiguous or excessive totals',()=>{
 for(const [text,paise] of [['rupees 900',90000],['rupees nine hundred',90000],['rupaye dedh sau',15000],['रुपये ९००',90000],['rupees 900.01',90001]])assert.equal(amountIn(text),paise,text);
 assert.equal(numericAmounts('rupees nine hundred for dinner'),'rupees 900 for dinner');
 for(const text of ['rupees 900 and rupees 200','rupees 900.001','rupees 900 or 800'])assert.throws(()=>amountIn(text),text);
 assert.equal(amountIn('rupees minus 900'),null);
});
test('unknown people and unsupported splits still clarify while retaining member names',()=>{
 for(const [text,field] of [[words.replace('by Priyansh rupees','by Rohan rupees'),'payer'],[words.replace('spread equal','split unequally'),'method'],[words.replace('rupees 900','rupees 900 or 800'),'amount']]){const f=fixture();f.submit(text);assert.deepEqual(f.operation.memberNames,['Priyansh','Piyush','Shivam']);assert.equal(f.session.field,field,text);assert.equal(f.submit('confirm expense').save,undefined);}
});
