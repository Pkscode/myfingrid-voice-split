import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceFlow} from '../public/workspace-voice.js';
import {commitExpenseBatch,validateBatchDraft} from '../public/expense-batch.js';
import {seedState,validateState,balances,canonicalJson,commitGroup} from '../public/domain.js';
import {validateInterpretation} from '../public/ai-fields.js';
import {load,persist} from '../public/storage.js';
import {command,proposal} from './fixtures/batch.js';
const fixture=()=>{const state=seedState();return new WorkspaceFlow({state,groups:state.groups,groupId:'flat',requestId:'batch-test',actors:new Map()});};
test('the exact repair phrase retains its participants even when the model clips the quoted clause',()=>{
 for(const clipped of [false,true])for(const participants of [null,[]]){
  const one='Priyansh paid 900 rupees for dinner split equally among everyone.',two='Piyush Paid for Repair worth 500 to be split between piyush and shivam',words='Create test with Priyansh, Piyush and Shivam. '+one+two,p=proposal();
  p.expenses[0]={...p.expenses[0],sourceText:one,description:'dinner'};p.expenses[1]={...p.expenses[1],sourceText:clipped?'Piyush Paid for Repair worth 500':two,description:'Repair',participantTexts:participants};
  const f=fixture();f.receiveInterpretation(p,words,f.ticket(),true);assert.deepEqual(f.batch.errors,['','']);assert.deepEqual(f.batch.drafts[1].participants.map(id=>f.group.members.find(m=>m.id===id).name),['Piyush','Shivam']);assert.deepEqual(validateBatchDraft(f.batch.drafts[1],f.groups).map(s=>s.amount),[25000,25000]);assert.equal(f.ledger.expenses.length,4);
 }
});
test('extended expense evidence keeps independent subsets and blocks unknown or unsupported trailing splits',()=>{
 const one='Priyansh paid 900 rupees for dinner',two='Piyush Paid for Repair worth 500',p=proposal();p.expenses[0]={...p.expenses[0],sourceText:one,description:'dinner',participantTexts:[]};p.expenses[1]={...p.expenses[1],sourceText:two,description:'Repair',participantTexts:[]};
 const intro='Create test with Priyansh, Piyush and Shivam. ',prefix=intro+one+' split equally between Priyansh and Piyush. '+two;
 const words=prefix+' to be split between piyush and shivam',f=fixture();f.receiveInterpretation(p,words,f.ticket());assert.deepEqual(f.batch.errors,['','']);assert.deepEqual(f.batch.drafts.map(d=>d.participants.map(id=>f.group.members.find(m=>m.id===id).name)),[['Priyansh','Piyush'],['Piyush','Shivam']]);
 const unknown=fixture(),bad=prefix+' to be split between Piyush, Shivam and Rohan';unknown.receiveInterpretation(p,bad,unknown.ticket());assert.ok(unknown.batch.errors[1]);assert.equal(unknown.confirmPreview(bad).saveBatch,undefined);
 assert.throws(()=>validateInterpretation(p,prefix+' to be split unequally between Piyush and Shivam'),/Unsupported split/);
 assert.throws(()=>validateInterpretation(p,words+' and 700 for another expense'),/omitted/);
});
test('exact reported command builds two independent unsaved expenses and saves one snapshot only after confirmation',()=>{
 const f=fixture(),before=canonicalJson(f.ledger);const result=f.receiveInterpretation(proposal(),command,f.ticket(),true);assert.equal(result.batchPreview,true);assert.equal(f.phase,'preview');assert.equal(f.batch.drafts.length,2);assert.deepEqual(f.batch.errors,['','']);assert.equal(canonicalJson(f.ledger),before);
 assert.deepEqual(f.batch.drafts.map(d=>validateBatchDraft(d,f.groups).map(s=>s.amount)),[[30000,30000,30000],[25000,25000]]);assert.equal(f.submit('confirm expense').saveBatch,undefined);assert.equal(f.submit('yes').saveBatch,undefined);
 const action=f.confirmPreview(command);assert.equal(action.saveBatch,true);const next=commitExpenseBatch(f.ledger,action.batch);assert.equal(next.groups.length,4);assert.equal(next.expenses.length,6);validateState(next);assert.deepEqual(next.expenses.slice(-2).map(e=>e.createdById),[undefined,undefined]);assert.deepEqual(balances(next,f.groupId).map(m=>m.net),[60000,-5000,-55000]);assert.strictEqual(commitExpenseBatch(next,action.batch),next);
});
test('batch evidence cannot merge amounts, swap clauses, invent names, overlap or omit requested transactions',()=>{
 for(const mutate of [p=>p.expenses[1].amountText='900',p=>p.expenses[1].payerText='Priyansh',p=>p.expenses[1].sourceText=p.expenses[0].sourceText,p=>p.expenses.reverse(),p=>p.expenses.pop(),p=>p.expenses[0].amountText='1400',p=>p.expenses[1].participantTexts=['Unknown'],p=>p.expenses[1].sourceText='invented',p=>p.expense=p.expenses[0]]){const p=proposal();mutate(p);assert.throws(()=>validateInterpretation(p,command));}
});
test('manual batch edits refresh each exact split and invalidate previous confirmation tickets',()=>{
 const f=fixture();f.receiveInterpretation(proposal(),command,f.ticket(),true);const old=f.ticket();f.markBatchEdited();assert.equal(f.confirmPreview(command).saveBatch,undefined);
 const drafts=structuredClone(f.batch.drafts);drafts[0].amount=100001;drafts[1].participants=[drafts[0].participants[0]];f.updateBatch(drafts);assert.deepEqual(validateBatchDraft(f.batch.drafts[0],f.groups).map(s=>s.amount),[33335,33333,33333]);assert.equal(f.submit('confirm expense',old).saveBatch,undefined);assert.equal(f.confirmPreview(command).saveBatch,true);
});
test('one invalid expense, stale group, partial request or failed write saves no partial group or expense',()=>{
 const f=fixture();f.receiveInterpretation(proposal(),command,f.ticket());const value=f.batchValue(),before=canonicalJson(f.ledger);const bad=structuredClone(value);bad.drafts[1].participants=['other-group'];assert.throws(()=>commitExpenseBatch(f.ledger,bad));assert.equal(canonicalJson(f.ledger),before);
 const next=commitExpenseBatch(f.ledger,value);const db={raw:null,getItem(){return this.raw;},setItem(){throw Error('full');}};assert.throws(()=>persist(db,next,null));assert.equal(load(db).state.groups.length,3);f.failed('full');assert.equal(f.batch.drafts.length,2);db.setItem=function(_key,value){this.raw=value;};persist(db,commitExpenseBatch(f.ledger,value),null);assert.equal(load(db).state.expenses.length,6);
 assert.throws(()=>commitExpenseBatch(commitGroup(f.ledger,value.operation),value));
 const partial={...next,applied:next.applied.filter(id=>id!==value.requestId+'-batch')};assert.throws(()=>commitExpenseBatch(partial,value));const changed=structuredClone(value);changed.drafts[0].amount++;assert.throws(()=>commitExpenseBatch(next,changed));assert.throws(()=>persist(db,next,'stale'));
});
test('batch edits with missing payer, invalid amounts, dates or unsupported splits cannot confirm',()=>{
 const f=fixture();f.receiveInterpretation(proposal(),command,f.ticket());for(const change of [d=>d.paidById=null,d=>d.amount=0,d=>d.date='2026-02-30',d=>d.method='unsupported']){const drafts=structuredClone(f.batch.drafts);change(drafts[1]);f.updateBatch(drafts);assert.ok(f.batch.errors[1]);assert.equal(f.confirmPreview(command).saveBatch,undefined);}
});

test('Hindi and Hinglish batches retain each clause, description and exact everyday amount',()=>{
 for(const [intro,one,two,names,groupName,description] of [
  ['यात्रा ग्रुप बनाओ आशा और कबीर के साथ। दो खर्च जोड़ो।','आशा ने १५० रुपये चाय के लिए दिए, सभी में बराबर बांटो।','कबीर ने ५०० रुपये खाने के लिए दिए, आशा और कबीर में बराबर बांटो।',['आशा','कबीर'],'यात्रा',['चाय','खाने']],
  ['Picnic group banao Asha aur Kabir ke saath. Do kharche add karo.','Asha ne dedh sau rupaye chai ke liye diye, sabhi mein barabar baanto.','Kabir ne paanch sau rupaye dinner ke liye diye, Asha aur Kabir mein barabar baanto.',['Asha','Kabir'],'Picnic',['chai','dinner']]
 ]){
  const p={kind:'create_group',groupName,memberNames:names,speakerText:null,expense:null,expenses:[{sourceText:one,amountText:'150',description:description[0],payerText:names[0],participantTexts:['everyone'],splitMethod:'equal',dateText:null},{sourceText:two,amountText:'500',description:description[1],payerText:names[1],participantTexts:names,splitMethod:'equal',dateText:null}]};
  if(groupName==='यात्रा')p.groupName=null;
  const f=fixture();f.receiveInterpretation(p,intro+one+two,f.ticket());assert.equal(f.group.name,groupName);assert.deepEqual(f.batch.errors,['','']);assert.deepEqual(f.batch.drafts.map(d=>validateBatchDraft(d,f.groups).map(s=>s.amount)),[[7500,7500],[25000,25000]]);
 }
});
test('existing group batches resolve speaker pronouns separately from payers and reject stale group membership',()=>{
 const one='I paid 900 rupees for tennis, split equally between me and Rahul Sharma.',two='Priya paid 500 rupees for dinner, split equally between Rahul Singh and Priya.';
 const p={kind:'expense',groupName:'Flatmates',memberNames:[],speakerText:null,expense:null,expenses:[{sourceText:one,amountText:'900',description:'tennis',payerText:'me',participantTexts:['me','Rahul Sharma'],splitMethod:'equal',dateText:null},{sourceText:two,amountText:'500',description:'dinner',payerText:'Priya',participantTexts:['Rahul Singh','Priya'],splitMethod:'equal',dateText:null}]};
 const f=fixture();f.contextGroup=true;f.receiveInterpretation(p,one+two,f.ticket(),true);assert.equal(f.batch.needsIdentity,true);assert.equal(f.confirmPreview(one+two).saveBatch,undefined);f.selectIdentity('rahul-r',true);assert.equal(f.actorId,'rahul-r');assert.equal(f.batch.drafts[0].paidById,'rahul-r');assert.equal(f.batch.drafts[1].paidById,'priya');assert.deepEqual(f.batch.errors,['','']);f.selectIdentity('priya',true);assert.equal(f.actorId,'rahul-r');
 const action=f.confirmPreview(one+two),next=commitExpenseBatch(f.ledger,action.batch);assert.equal(next.groups.length,3);assert.equal(next.expenses.length,6);assert.ok(next.expenses.slice(-2).every(e=>e.createdById==='rahul-r'));
 const changed=structuredClone(f.ledger);changed.groups[0].members.push({id:'other',name:'Other Person'});assert.throws(()=>commitExpenseBatch(changed,action.batch),/group changed/);
});
test('batch group edits keep identity-based participants and prohibit silently removing referenced members',()=>{
 const f=fixture();f.receiveInterpretation(proposal(),command,f.ticket());const old=f.ticket();f.updateBatchGroup('Tennis',['Shivam','Priyansh','Piyush']);assert.equal(f.group.name,'Tennis');assert.equal(f.batch.dirty,true);assert.equal(f.confirmPreview(command).saveBatch,undefined);assert.equal(f.group.members.find(m=>m.id===f.batch.drafts[0].paidById).name,'Priyansh');assert.deepEqual(f.batch.drafts[1].participants.map(id=>f.group.members.find(m=>m.id===id).name),['Piyush','Shivam']);
 f.updateBatch(f.batch.drafts);assert.equal(f.submit('confirm expense',old).saveBatch,undefined);f.updateBatchGroup('Tennis',['Priyansh','Shivam']);assert.match(f.batch.groupError,/before removing/);assert.equal(f.confirmPreview(command).saveBatch,undefined);assert.equal(f.batch.drafts.length,2);
});
test('unknown/ambiguous payers and unsupported methods remain editable but cannot save until resolved',()=>{
 for(const [source,payer,method] of [['Rahul paid 100 rupees for tea split equally between Priya and Rahul Sharma.','Rahul','equal'],['Rohan paid 100 rupees for tea split unequally between Priya and Rahul Sharma.','Rohan','unsupported']]){
  const second='Priya paid 500 rupees for dinner split equally between Priya and Rahul Singh.';
  const p={kind:'expense',groupName:'Flatmates',memberNames:[],speakerText:null,expense:null,expenses:[{sourceText:source,amountText:'100',description:'tea',payerText:payer,participantTexts:['Priya','Rahul Sharma'],splitMethod:method,dateText:null},{sourceText:second,amountText:'500',description:'dinner',payerText:'Priya',participantTexts:['Priya','Rahul Singh'],splitMethod:'equal',dateText:null}]};const f=fixture();f.contextGroup=true;f.receiveInterpretation(p,source+second,f.ticket());assert.ok(f.batch.errors[0]);assert.equal(f.confirmPreview(source+second).saveBatch,undefined);assert.equal(f.ledger.expenses.length,4);
 }
});
test('declared batches cannot quietly become one expense, and omitted numeric evidence is rejected',()=>{
 const p=proposal();assert.throws(()=>validateInterpretation({...p,expense:p.expenses[0],expenses:[]},command));assert.throws(()=>validateInterpretation(p,command.replace('two transactions','three transactions')));assert.throws(()=>validateInterpretation(p,command+' and 700 for a third expense'));
});


test('explicit group-wide clauses may reference new members listed in the introduction without inventing people',()=>{
 const p=proposal();p.expenses[0].participantTexts=[...p.memberNames];const f=fixture();f.receiveInterpretation(p,command,f.ticket());assert.deepEqual(f.batch.errors,['','']);assert.equal(f.batch.drafts[0].participants.length,3);
 p.expenses[0].participantTexts.push('Unknown');assert.throws(()=>validateInterpretation(p,command));
});

test('the interrupted scalar command keeps dinner and an unfinished boating expense without guessed money or shares',()=>{
 const text='I want to create a group name test for scalar and I want to add Piyush Shivam and Priyansh on do it and I want to track transaction done by Priyansh for the purpose of dinner worth 900 to be split equally a transaction done by Shivam for the purpose of boating to be SP';
 const p={kind:'create_group',groupName:'test for scalar',memberNames:['Piyush','Shivam','Priyansh'],speakerText:null,expense:null,expenses:[{sourceText:'transaction done by Priyansh for the purpose of dinner worth 900 to be split equally',amountText:'900',description:'dinner',payerText:'Priyansh',participantTexts:null,splitMethod:null,dateText:null},{sourceText:'transaction done by Shivam for the purpose of boating to be SP',amountText:null,description:'boating',payerText:'Shivam',participantTexts:null,splitMethod:null,dateText:null}]};
 const f=fixture();f.receiveInterpretation(p,text,f.ticket(),true);assert.equal(f.group.name,'test for scalar');assert.equal(f.batch.drafts.length,2);assert.equal(f.batch.drafts[0].amount,90000);assert.deepEqual(validateBatchDraft(f.batch.drafts[0],f.groups).map(s=>s.amount),[30000,30000,30000]);assert.equal(f.group.members.find(m=>m.id===f.batch.drafts[1].paidById).name,'Shivam');assert.equal(f.batch.drafts[1].amount,null);assert.equal(f.batch.drafts[1].participants,null);assert.equal(f.batch.drafts[1].method,null);assert.ok(f.batch.errors[1]);assert.equal(f.confirmPreview(text).saveBatch,undefined);assert.equal(f.ledger.groups.length,3);
 const drafts=structuredClone(f.batch.drafts);drafts[1].amount=50000;drafts[1].method='equal';drafts[1].participants=f.group.members.slice(0,2).map(m=>m.id);f.updateBatch(drafts);assert.equal(f.confirmPreview(text).saveBatch,true,JSON.stringify(f.batch.errors));
 const omitted={...p,expense:p.expenses[0],expenses:[]};delete omitted.expense.sourceText;assert.throws(()=>validateInterpretation(omitted,text));
 const fallback=fixture();fallback.submit(text);assert.equal(fallback.operation,null);assert.notEqual(fallback.phase,'preview');
});


test('the canonical provider list and identical redundant legacy batch field preserve every transaction once',()=>{
 const p=proposal(),{expense,...canonical}=p;const f=fixture();f.receiveInterpretation(canonical,command,f.ticket(),true);assert.equal(f.batch.drafts.length,2);assert.deepEqual(f.batch.errors,['','']);
 const {sourceText,...redundant}=p.expenses[0];const result=validateInterpretation({...p,expense:redundant},command);assert.equal(result.expense,null);assert.equal(result.expenses.length,2);assert.equal(p.expense,null);
 assert.throws(()=>validateInterpretation({...p,expense:{...redundant,amountText:'901'}},command));
});

test('grounded Piyush/Shivam AI participants survive unresolved rule-parser connectors in the repair preview',()=>{
 for(const ending of ['Piyush and Shivam only','Piyush Shivam','Piyush aur Shivam hi'])for(const participants of [['Piyush','Shivam'],null]){
  const one='Priyansh paid 900 rupees for dinner split equally among everyone.',two='Piyush paid 500 rupees for repair split equally between '+ending+'.',words='Create test with Priyansh, Piyush and Shivam. '+one+two;
  const p=proposal();p.expenses[0]={...p.expenses[0],sourceText:one,description:'dinner'};p.expenses[1]={...p.expenses[1],sourceText:two,description:'repair',participantTexts:participants};const f=fixture();f.receiveInterpretation(p,words,f.ticket(),true);
  assert.deepEqual(f.batch.errors,['','']);assert.deepEqual(f.batch.drafts[1].participants.map(id=>f.group.members.find(m=>m.id===id).name),['Piyush','Shivam']);assert.deepEqual(validateBatchDraft(f.batch.drafts[1],f.groups).map(s=>s.amount),[25000,25000]);assert.equal(f.ledger.groups.length,3);assert.equal(f.ledger.expenses.length,4);
 }
});
test('participant recovery cannot ignore extra people, add missing model people, deduplicate names or guess an ambiguous name',()=>{
 for(const [ending,names] of [['Piyush, Shivam and Rohan',['Piyush','Shivam']],['Piyush and Shivam only',['Priyansh','Piyush','Shivam']],['Piyush, Piyush and Shivam only',['Piyush','Shivam']]]){
  const one='Priyansh paid 900 rupees for dinner split equally among everyone.',two='Piyush paid 500 rupees for repair split equally between '+ending+'.',words='Create test with Priyansh, Piyush and Shivam. '+one+two;
  const p=proposal();p.expenses[0]={...p.expenses[0],sourceText:one,description:'dinner'};p.expenses[1]={...p.expenses[1],sourceText:two,description:'repair',participantTexts:names};const f=fixture();
  try{f.receiveInterpretation(p,words,f.ticket());assert.ok(f.batch.errors[1]);assert.equal(f.confirmPreview(words).saveBatch,undefined);}catch(error){assert.match(error.message,/person|Participants/);}
 }
});


test('known participants omitted by an AI proposal remain in the exact spoken subset',()=>{
 const one='Priyansh paid 900 rupees for dinner split equally among everyone.',two='Piyush paid 500 rupees for repair split equally between Piyush and Shivam and Priyansh only.',words='Create test with Priyansh, Piyush and Shivam. '+one+two;
 const p=proposal();p.expenses[0]={...p.expenses[0],sourceText:one,description:'dinner'};p.expenses[1]={...p.expenses[1],sourceText:two,description:'repair'};const f=fixture();f.receiveInterpretation(p,words,f.ticket());assert.deepEqual(f.batch.errors,['','']);assert.equal(f.batch.drafts[1].participants.length,3);
});


test('a grounded combined model participant hint resolves through the same exact-name rules',()=>{
 const one='Priyansh paid 900 rupees for dinner split equally among everyone.',two='Piyush paid 500 rupees for repair split equally for Piyush Shivam.',words='Create test with Priyansh, Piyush and Shivam. '+one+two;
 const p=proposal();p.expenses[0]={...p.expenses[0],sourceText:one,description:'dinner'};p.expenses[1]={...p.expenses[1],sourceText:two,description:'repair',participantTexts:['Piyush Shivam']};const f=fixture();f.receiveInterpretation(p,words,f.ticket());assert.deepEqual(f.batch.errors,['','']);assert.deepEqual(f.batch.drafts[1].participants.map(id=>f.group.members.find(m=>m.id===id).name),['Piyush','Shivam']);assert.deepEqual(validateBatchDraft(f.batch.drafts[1],f.groups).map(s=>s.amount),[25000,25000]);
});
