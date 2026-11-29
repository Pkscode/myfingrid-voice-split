import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {WorkspaceFlow} from '../public/workspace-voice.js';
import {seedState,money} from '../public/domain.js';
import {validateBatchDraft} from '../public/expense-batch.js';
import {parseMoney} from '../public/numbers.js';
import {addMemberNames} from '../public/member-entry.js';
import {command,proposal} from './fixtures/batch.js';
// Minimal DOM substitute exercises the real UI handlers, not microphone/layout fidelity.
class Node{
 constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.value='';this.hidden=false;this.disabled=false;}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 querySelectorAll(selector){const found=[];const match=node=>selector.startsWith('.')?node.className?.split(' ').includes(selector.slice(1)):node.name===selector.match(/name=([^\]]+)/)?.[1]&&(!selector.endsWith(':checked')||node.checked);for(const child of this.children){if(match(child))found.push(child);if(child.querySelectorAll)found.push(...child.querySelectorAll(selector));}return found;}
 querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
}
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
function fixture(words=command,interpretation=proposal()){
 const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,new Node('div'));return nodes.get(id);},state=seedState(),flow=new WorkspaceFlow({state,groups:state.groups,groupId:'flat',requestId:'ui-batch',actors:new Map()});flow.receiveInterpretation(interpretation,words,flow.ticket(),true);
 const element=(tag,text,className)=>Object.assign(new Node(tag),{textContent:text,className});
 const context={flow,$,saving:false,aiRunner:{busy:false},speech:{stop(){}},element,document:{createElement:tag=>new Node(tag),createTextNode:text=>({textContent:text})},memberName:m=>m.name,validateBatchDraft,parseMoney,addMemberNames,handle:action=>{context.action=action;},showFlow:()=>context.renderBatchReview(),sharesIn(container,shares){container.replaceChildren(...shares.map(s=>element('p',money(s.amount))));}};
 vm.createContext(context);vm.runInContext(app.slice(app.indexOf('function markBatchInput()'),app.indexOf('function renderWorkspacePreview()')),context);$('voiceGroupName').value=flow.operation.name;$('transcript').value=words;context.renderBatchReview();return {...context,nodes,context};
}
test('one editable review shows independent shares, prevents dirty save, refreshes edits and confirms the whole batch',()=>{
 const f=fixture(),cards=f.$('batchExpenses').children;assert.equal(cards.length,2);assert.equal(cards[0].querySelector('[name=amount]').value,'900.00');assert.equal(cards[1].querySelector('[name=amount]').value,'500.00');assert.equal(cards[0].querySelectorAll('[name=participants]:checked').length,3);assert.equal(cards[1].querySelectorAll('[name=participants]:checked').length,2);assert.equal(f.$('confirmBatch').disabled,false);
 cards[1].querySelector('[name=amount]').value='700';f.$('batchForm').oninput();assert.equal(f.$('confirmBatch').disabled,true);assert.ok(cards[0].querySelector('.batch-shares').hidden);assert.equal(f.flow.confirmPreview(command).saveBatch,undefined);
 f.$('batchForm').onsubmit({preventDefault(){}});assert.equal(f.flow.batch.drafts[1].amount,70000);assert.equal(f.$('confirmBatch').disabled,false);assert.equal(f.$('batchExpenses').children[1].querySelector('.batch-shares').children[0].textContent,'₹350');assert.equal(f.flow.ledger.expenses.length,4);f.$('confirmBatch').onclick();assert.equal(f.context.action.saveBatch,true);assert.equal(f.context.action.batch.drafts.length,2);
});
test('invalid amount input remains editable and pending member/group edits join the refreshed review',()=>{
 const f=fixture();f.$('batchExpenses').children[1].querySelector('[name=amount]').value='700.999';f.$('batchForm').oninput();f.$('batchForm').onsubmit({preventDefault(){}});assert.equal(f.$('confirmBatch').disabled,true);assert.equal(f.$('batchExpenses').children[1].querySelector('[name=amount]').value,'700.999');assert.ok(f.flow.batch.errors[1]);
 f.$('batchExpenses').children[1].querySelector('[name=amount]').value='700';f.$('voiceMemberInput').value='Asha';f.$('voiceGroupName').value='Tennis trip';f.$('batchForm').oninput();f.$('batchForm').onsubmit({preventDefault(){}});assert.equal(f.flow.group.name,'Tennis trip');assert.equal(f.flow.group.members.length,4);assert.equal(f.flow.batch.drafts[0].participants.length,3);assert.equal(f.$('confirmBatch').disabled,false);assert.equal(f.flow.ledger.groups.length,3);
});

test('an unfinished expense keeps its payer, shows blank unknown fields and blocks the whole save',()=>{
 const f=fixture(),drafts=structuredClone(f.flow.batch.drafts);drafts[1].amount=null;drafts[1].participants=null;drafts[1].method=null;f.flow.updateBatch(drafts);f.context.renderBatchReview();const card=f.$('batchExpenses').children[1];
 assert.equal(card.querySelector('[name=paidById]').value,drafts[1].paidById);assert.equal(card.querySelector('[name=amount]').value,'');assert.equal(card.querySelectorAll('[name=participants]:checked').length,0);assert.equal(card.querySelector('[name=equal]').checked,false);assert.equal(f.$('confirmBatch').disabled,true);assert.equal(f.flow.ledger.expenses.length,4);
 card.querySelector('[name=amount]').value='500';card.querySelector('[name=equal]').checked=true;card.querySelectorAll('[name=participants]').slice(1).forEach(input=>input.checked=true);f.$('batchForm').oninput();f.$('batchForm').onsubmit({preventDefault(){}});assert.equal(f.$('confirmBatch').disabled,false);assert.equal(f.flow.batch.drafts[0].amount,90000);assert.equal(f.flow.batch.drafts[1].participants.length,2);assert.equal(f.flow.ledger.expenses.length,4);
});


test('the repair review preselects Piyush/Shivam and displays INR 250 each without manual input',()=>{
 const one='Priyansh paid 900 rupees for dinner split equally among everyone.',two='Piyush Paid for Repair worth 500 to be split between piyush and shivam',words='Create test with Priyansh, Piyush and Shivam. '+one+two;const p=proposal();p.expenses[0]={...p.expenses[0],sourceText:one,description:'dinner'};p.expenses[1]={...p.expenses[1],sourceText:'Piyush Paid for Repair worth 500',description:'Repair',participantTexts:[]};
 const f=fixture(words,p),card=f.$('batchExpenses').children[1],selected=card.querySelectorAll('[name=participants]:checked').map(input=>f.flow.group.members.find(m=>m.id===input.value).name);assert.deepEqual(selected,['Piyush','Shivam']);assert.deepEqual(card.querySelector('.batch-shares').children.map(n=>n.textContent),['₹250','₹250']);assert.equal(f.$('confirmBatch').disabled,false);assert.equal(f.flow.ledger.expenses.length,4);
});
