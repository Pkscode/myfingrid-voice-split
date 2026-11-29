import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceFlow,commitWorkspaceExpense} from '../public/workspace-voice.js';
import {VoiceFlow} from '../public/conversation.js';
import {seedState,validateState,validateDraft,commitGroup} from '../public/domain.js';
import {persist,load} from '../public/storage.js';
const fixture=()=>{const state=seedState();return new WorkspaceFlow({state,groups:state.groups,groupId:'flat',requestId:'complete',actors:new Map()});};
const complete='Create a group called Party with Priyansh and Piyush and Shivam. Adding as Priyansh. Add transaction done by Priyansh was 900 split equally';
test('recording phrases accept natural creation and named-last groups without repeated questions',()=>{
 const f=fixture();f.submit('I want to create a group with Piyush and Priyansh and Shivam with name Test');assert.equal(f.phase,'preview',f.detail);assert.equal(f.operation.name,'Test');assert.deepEqual(f.operation.memberNames,['Piyush','Priyansh','Shivam']);
 const g=fixture();g.submit('I would like to create a group called Party with Asha and Kabir');assert.equal(g.phase,'preview');
});
test('one complete command previews group, attribution and exact shares before one atomic save',()=>{
 const f=fixture(),before=structuredClone(f.ledger);assert.equal(f.submit(complete).preview,true);assert.equal(f.phase,'preview',f.detail);assert.equal(f.mode,'expense');assert.deepEqual(f.ledger,before);assert.equal(f.draft.amount,90000);assert.equal(f.draft.description,'Shared expense');assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[30000,30000,30000]);
 assert.equal(f.submit('confirm group').saveWorkspace,undefined);assert.equal(f.submit('yes').save,undefined);
 const result=f.submit('confirm expense');assert.equal(result.save,true);const next=commitWorkspaceExpense(before,f.operation,result.draft);validateState(next);assert.equal(next.groups.length,before.groups.length+1);assert.equal(next.expenses.length,before.expenses.length+1);assert.strictEqual(commitWorkspaceExpense(next,f.operation,result.draft),next);assert.equal(next.expenses.at(-1).createdById,f.draft.actorId);
});
test('a named payer does not require speaker attribution or silently become the speaker',()=>{
 const f=fixture();f.submit(complete.replace('Adding as Priyansh. ',''));assert.equal(f.phase,'preview');assert.equal(f.actorId,null);assert.equal(f.draft.actorId,undefined);assert.equal(f.draft.paidById,f.group.members[0].id);assert.equal(f.draft.amount,90000);assert.equal(f.actors.size,0);
 const action=f.submit('confirm expense');const next=commitWorkspaceExpense(f.ledger,f.operation,action.draft);assert.equal(next.expenses.at(-1).createdById,undefined);validateState(next);
});
test('clarification replies fill every supplied field instead of discarding the rest',()=>{
 const f=new VoiceFlow({groups:seedState().groups,groupId:'flat',requestId:'reply',actors:new Map([['flat','priya']])});f.submit('Add an expense');assert.equal(f.session.field,'amount');f.submit('I paid 900 rupees for dinner. Split equally between Priya and Rahul Sharma');assert.equal(f.phase,'preview',f.detail);assert.equal(f.draft.description,'dinner');assert.equal(f.draft.amount,90000);
 const g=new VoiceFlow({groups:seedState().groups,groupId:'flat',requestId:'reply2',actors:new Map([['flat','priya']])});g.submit('I paid 900 rupees for dinner. Split equally between Rahul and me');assert.equal(g.session.field,'member');g.submit('Split equally between Rahul Sharma and me');assert.equal(g.phase,'preview');
});
test('group edits and expense edits require a fresh combined preview, cancellation never creates a group',()=>{
 const f=fixture();f.submit(complete);const old=f.ticket();f.updateAction('Dinner',['Piyush','Priyansh','Shivam']);assert.equal(f.phase,'preview',f.detail);assert.equal(f.group.name,'Dinner');assert.equal(f.group.members.find(m=>m.id===f.actorId).name,'Priyansh');assert.equal(f.group.members.find(m=>m.id===f.draft.paidById).name,'Priyansh');assert.equal(f.submit('confirm expense',old).save,undefined);
 const edit=f.editPreview();f.manual({...edit,amount:1001,description:'Dinner'});assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[333,335,333]);assert.equal(f.submit('cancel').cancel,true);assert.equal(f.ledger.groups.length,3);
});
test('combined saves preserve snapshots and retry without partially persisted groups',()=>{
 const f=fixture();f.submit(complete);const action=f.submit('confirm expense'),raw=JSON.stringify(f.ledger),db={raw,getItem(){return this.raw;},setItem(){throw Error('full');}};
 const next=commitWorkspaceExpense(f.ledger,f.operation,action.draft);assert.throws(()=>persist(db,next,raw));assert.equal(load(db).state.groups.length,3);f.failed('full');assert.equal(f.phase,'preview');assert.deepEqual(f.submit('confirm expense').draft,action.draft);
 db.setItem=function(_key,value){this.raw=value;};persist(db,next,raw);assert.equal(load(db).state.groups.length,4);assert.equal(load(db).state.expenses.length,5);assert.throws(()=>persist(db,next,raw));
 assert.throws(()=>commitWorkspaceExpense(f.ledger,f.operation,{...action.draft,groupId:'flat'}));assert.deepEqual(f.ledger,seedState());
});
test('Hindi and Hinglish compound commands keep explicit payer and group-wide shares',()=>{
 for(const text of ['Picnic naam ka group banao. Asha aur Kabir ko add karo. Maine dedh sau rupaye chai ke liye diye. Asha aur Kabir ke beech barabar baanto.','पार्टी नाम का ग्रुप बनाओ। आशा और कबीर को जोड़ो। मैंने १५० रुपये चाय के लिए दिए। आशा और कबीर के बीच बराबर बांटो।']){
  const f=fixture();f.submit(text);assert.equal(f.phase,'identity',f.detail);f.selectIdentity(f.group.members[0].id,true);assert.equal(f.phase,'preview',f.detail);assert.equal(f.draft.amount,15000);assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[7500,7500]);
 }
});
test('group preview can accept its first expense in the next turn without saving the group first',()=>{
 const f=fixture();f.submit('Create a group called Party with Priyansh and Piyush and Shivam');f.submit('Add transaction done by Priyansh was 900 split equally');assert.equal(f.phase,'preview');assert.equal(f.draft.actorId,undefined);assert.equal(f.ledger.groups.length,3);
});
test('complete commands retain uncertain transcript gates, unknown names and unsupported split safeguards',()=>{
 const f=fixture();f.receiveSpeech(complete,null,f.ticket());assert.ok(f.pending);assert.equal(f.pending.previewed,true);assert.equal(f.ledger.groups.length,3);f.acceptTranscript();assert.equal(f.phase,'preview');
 for(const [text,field] of [[complete.replace('done by Priyansh','done by Rohan'),'payer'],[complete.replace('900 split','900 or 800 split'),'amount'],[complete.replace('split equally','split unequally'),'method']]){const g=fixture();g.submit(text);assert.equal(g.session.field,field,text);assert.equal(g.submit('confirm expense').save,undefined);}
});

test('one explicit review click accepts uncertain words and saves the complete combined preview',()=>{
 const f=fixture();f.receiveSpeech(complete,null,f.ticket());assert.equal(f.pending.previewed,true);assert.equal(f.phase,'preview');assert.equal(f.submit('confirm expense').save,undefined);assert.equal(f.ledger.groups.length,3);
 const action=f.confirmPreview(complete);assert.equal(action.save,true);assert.equal(f.pending,null);assert.equal(commitWorkspaceExpense(f.ledger,f.operation,action.draft).groups.length,4);
 const group=fixture(),words='Create a group called Trip with Asha and Kabir';group.receiveSpeech(words,.2,group.ticket());assert.equal(group.confirmPreview(words).saveWorkspace,true);
});
test('changing uncertain words rebuilds a preview instead of saving stale shares or duplicate groups',()=>{
 const f=fixture();f.receiveSpeech(complete,null,f.ticket());const old=f.ticket();const action=f.confirmPreview(complete.replace('900','1200'));assert.equal(action.save,undefined);assert.equal(f.phase,'preview');assert.equal(f.draft.amount,120000);assert.equal(f.groups.filter(g=>g.name==='Party').length,1);assert.equal(f.submit('confirm expense',old).save,undefined);assert.equal(f.confirmPreview(complete.replace('900','1200')).save,true);
 const g=fixture();g.receiveSpeech(complete,null,g.ticket());assert.equal(g.submit('cancel').cancel,true);assert.equal(g.confirmPreview(complete).save,undefined);assert.equal(g.ledger.groups.length,3);
});

test('editing a complete confirmed-confidence transcript refreshes the same combined request',()=>{
 const f=fixture();f.receiveSpeech(complete,.99,f.ticket());const old=f.ticket(),request=f.operation.requestId;f.wordsChanged=true;assert.equal(f.confirmPreview(complete).save,undefined);
 f.submitTranscript(complete.replace('900','1200'));assert.equal(f.phase,'preview');assert.equal(f.draft.amount,120000);assert.equal(f.operation.requestId,request);assert.equal(f.submit('confirm expense',old).save,undefined);assert.equal(f.ledger.groups.length,3);
});

test('screenshot fallback retains a named new group instead of asking for an existing group',()=>{
 const words='want to create a group with the name test and I want members Priyansh Piyush and Shivam and I would like to add a transaction worth 900 done by Priyansh that is to be split equally in the name of dinner and';
 const f=fixture();f.submit(words);assert.equal(f.mode,'group');assert.equal(f.operation.name,'test');assert.equal(f.actionField,'members');assert.ok(f.expenseText.includes('transaction worth 900'));assert.equal(f.routeIntent,undefined);assert.equal(f.ledger.groups.length,3);
 f.choose('separate-member-words');assert.equal(f.phase,'preview',f.detail);assert.equal(f.draft.amount,90000);assert.deepEqual(f.operation.memberNames,['Priyansh','Piyush','Shivam']);assert.equal(f.submit('yes').save,undefined);
 const g=fixture();g.submit(words.replace('Priyansh Piyush and Shivam','Priyansh and Piyush and Shivam'));assert.equal(g.phase,'preview',g.detail);assert.equal(g.operation.name,'test');assert.equal(g.draft.amount,90000);assert.equal(g.draft.description,'dinner');
});

test('group name and member-request clauses are separated before a tracked transaction',()=>{
 const text='I want to create a group name Test for Scaler and I want to add Piyush and Shivam and Priyansh and I want to track transaction done by Priyansh worth 900 rupees for dinner split equally';
 const f=fixture();f.submit(text);assert.equal(f.operation.name,'Test for Scaler');assert.deepEqual(f.operation.memberNames,['Piyush','Shivam','Priyansh']);assert.equal(f.phase,'preview',f.detail);assert.equal(f.draft.amount,90000);
});
