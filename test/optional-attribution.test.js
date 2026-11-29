import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceFlow,commitWorkspaceExpense} from '../public/workspace-voice.js';
import {seedState,validateDraft,validateState,commitDraft} from '../public/domain.js';
import {previewText} from '../public/language.js';
const fixture=()=>{const state=seedState();return new WorkspaceFlow({state,groups:state.groups,groupId:'flat',requestId:'optional',actors:new Map()});};
const screenshot='Create a group called Test with Priyansh and Piyush and Shivam and add a transaction done by Priyansh worth 900 rupees for buying something';
test('screenshot wording reaches a complete split without an identity or method question',()=>{
 const f=fixture();assert.equal(f.submit(screenshot).preview,true);assert.equal(f.phase,'preview',f.detail);assert.equal(f.draft.amount,90000);assert.equal(f.draft.description,'buying something');assert.equal(f.draft.paidById,f.group.members[0].id);assert.equal(f.draft.actorId,undefined);assert.equal(f.actors.size,0);assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[30000,30000,30000]);assert.match(previewText(f.draft,f.groups),/Added by: not recorded/);
 const next=commitWorkspaceExpense(f.ledger,f.operation,f.confirmPreview(screenshot).draft);validateState(next);assert.equal(next.expenses.at(-1).createdById,undefined);
});
test('uncertain screenshot words need just the one explicit review click',()=>{
 const f=fixture();f.receiveSpeech(screenshot,null,f.ticket());assert.equal(f.pending.previewed,true);assert.equal(f.ledger.groups.length,3);assert.equal(f.submit('confirm expense').save,undefined);assert.equal(f.confirmPreview(screenshot).save,true);
});
test('an existing group with all named roles also skips the speaker question',()=>{
 const f=fixture();f.submit('Rahul Sharma paid 900 rupees for dinner in Flatmates. Split equally between Rahul Sharma and Priya');assert.equal(f.phase,'preview',f.detail);assert.equal(f.draft.actorId,undefined);assert.equal(f.draft.paidById,'rahul-s');assert.equal(f.actors.size,0);const next=commitDraft(f.ledger,f.confirmPreview('').draft);validateState(next);assert.equal(next.expenses.at(-1).createdById,undefined);
 const value=f.draft;assert.throws(()=>f.manual({...value,paidById:'unknown'}));
});
test('pronouns, implied speaker shares and personal balances still require identity',()=>{
 for(const text of [screenshot.replace('done by Priyansh worth','done by me worth'),'I paid 900 rupees for dinner in Flatmates. Split equally between Priya and me','Rahul Sharma paid 900 rupees for dinner in Flatmates. Split equally with Priya','What do I owe in Flatmates?']){
  const f=fixture();f.submit(text);assert.equal(f.phase,'identity',text);assert.equal(f.submit('confirm expense').save,undefined);assert.equal(f.phase,'identity');
 }
});
test('unattributed previews stay editable and preserve absent attribution through correction',()=>{
 const f=fixture();f.submit(screenshot);const old=f.ticket(),edit=f.editPreview();f.manual({...edit,amount:1001});assert.equal(f.draft.actorId,undefined);assert.equal(f.submit('confirm expense',old).save,undefined);assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[335,333,333]);
 const next=commitWorkspaceExpense(f.ledger,f.operation,f.confirmPreview('').draft),expense=next.expenses.at(-1);const corrected=commitDraft(next,{...expense,actorId:undefined,requestId:'correction',editId:expense.id,baseVersion:1,amount:1500});assert.equal(corrected.expenses.at(-1).createdById,undefined);assert.equal(corrected.expenses.at(-1).updatedById,undefined);validateState(corrected);
});
test('compound defaults never replace explicit subset, unsupported split, unknown name or date',()=>{
 for(const [text,field] of [[screenshot.replace('Priyansh worth','Rohan worth'),'payer'],[screenshot+' split unequally','method'],[screenshot+' split equally among everyone except Shivam','participants'],[screenshot+' yesterday','date']]){const f=fixture();f.submit(text);assert.equal(f.session.field,field,text);assert.notEqual(f.phase,'preview');}
 for(const suffix of [' split equally between Priyansh and Shivam',' between Priyansh and Shivam']){const f=fixture();f.submit(screenshot+suffix);assert.equal(f.phase,'preview',f.detail);assert.equal(f.draft.participants.length,2);assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[45000,45000]);}
});

test('a later pronoun asks once and retains the complete unattributed draft',()=>{
 const f=fixture();f.submit(screenshot);f.submit('paid by me');assert.equal(f.phase,'identity');assert.equal(f.draft.amount,90000);f.selectIdentity(f.group.members[1].id,true);assert.equal(f.phase,'preview');assert.equal(f.draft.amount,90000);assert.equal(f.draft.actorId,f.group.members[1].id);assert.equal(f.draft.paidById,f.group.members[1].id);
});
