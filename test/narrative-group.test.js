import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceFlow,workspaceIntent,commitWorkspaceExpense} from '../public/workspace-voice.js';
import {seedState,validateState,validateDraft} from '../public/domain.js';
const words='so I want to create a group and it will contain Priyansh and Piyush and Shivam and it will be named as test to and currently only transactio to be added into it is by Priyansh that is of 900 rupees for dinner and it is to be split equally';
const fixture=()=>{const state=seedState();return new WorkspaceFlow({state,groups:state.groups,groupId:'flat',requestId:'narrative',actors:new Map()});};
test('screenshot narrative creates a new group and its transaction, instead of asking for an existing group',()=>{
 const intent=workspaceIntent(words);assert.equal(intent.kind,'group');assert.equal(intent.name,'test to');assert.equal(intent.names,'Priyansh and Piyush and Shivam');
 const f=fixture();assert.equal(f.submit(words).preview,true);assert.equal(f.phase,'preview',f.detail);assert.equal(f.operation.name,'test to');assert.deepEqual(f.operation.memberNames,['Priyansh','Piyush','Shivam']);assert.equal(f.draft.amount,90000);assert.equal(f.draft.description,'dinner');assert.equal(f.draft.paidById,f.group.members[0].id);assert.equal(f.draft.actorId,undefined);assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[30000,30000,30000]);assert.equal(f.ledger.groups.length,3);
 const next=commitWorkspaceExpense(f.ledger,f.operation,f.confirmPreview(words).draft);validateState(next);assert.equal(next.groups.at(-1).name,'test to');assert.equal(next.expenses.at(-1).description,'dinner');
});
test('uncertain narrative speech gets one combined word-and-preview confirmation',()=>{
 const f=fixture();f.receiveSpeech(words,null,f.ticket());assert.equal(f.pending.previewed,true);assert.equal(f.submit('yes').save,undefined);assert.equal(f.ledger.groups.length,3);assert.equal(f.confirmPreview(words).save,true);
});
test('a complete group command can recover an existing-group question without losing its expense',()=>{
 const f=fixture();f.submit('Rahul Sharma paid 900 rupees for dinner');assert.equal(f.mode,'target');f.submit(words);assert.equal(f.phase,'preview',f.detail);assert.equal(f.mode,'expense');assert.equal(f.operation.name,'test to');assert.equal(f.draft.amount,90000);
});
test('narrative filler is bounded and does not bypass duplicate names, payers or split validation',()=>{
 const full=fixture();full.submit(words.replace('transactio to','transaction to'));assert.equal(full.phase,'preview');
 for(const prefix of ['So, ','Okay, ','Well ']){const f=fixture();f.submit(prefix+words.slice(3));assert.equal(f.phase,'preview',f.detail);}
 const unknown=fixture();unknown.submit(words.replace('by Priyansh that','by Rohan that'));assert.equal(unknown.session.field,'payer');assert.equal(unknown.submit('confirm expense').save,undefined);
 const unequal=fixture();unequal.submit(words.replace('split equally','split unequally'));assert.equal(unequal.session.field,'method');assert.notEqual(unequal.phase,'preview');
 const duplicate=fixture();duplicate.submit(words.replace('and Piyush and Shivam','and Priyansh and Shivam'));assert.notEqual(duplicate.phase,'preview');assert.equal(duplicate.ledger.groups.length,3);
});
