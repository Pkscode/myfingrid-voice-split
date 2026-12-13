import test from 'node:test';
import assert from 'node:assert/strict';
import {invoiceTurn} from '../public/invoice-conversation.js';
import {planReceipt,receiptMatches,shareReceipt,invoiceChargeAmount} from '../public/receipt-split.js';
import {balances} from '../public/domain.js';
const group={id:'invoice-fixture',name:'Weekend',members:[{id:'a',name:'Asha'},{id:'k',name:'Kabir'},{id:'m',name:'Meera'}]};
const fresh=()=>({group,groupId:group.id,lines:[],people:[],preferences:{a:{alcohol:false,diet:'nonveg'},k:{alcohol:false,diet:'nonveg'},m:{alcohol:false,diet:'nonveg'}},printedTotal:null,acceptedGap:null});
function say(text,model=fresh()){
 const before=structuredClone(model),read=invoiceTurn(text,model,{actorId:'a'});assert.deepEqual(model,before,'a turn never mutates its input');
 assert.equal(read.question,null,read.question+' · '+text);return read.model;
}
function plan(model){return planReceipt({items:model.lines.filter(l=>l.tag!=='SHARED_TAX_CHARGE'),charges:model.lines.filter(l=>l.tag==='SHARED_TAX_CHARGE'),people:model.people,preferences:model.preferences,printedTotal:model.printedTotal,acceptGap:model.acceptedGap!==null&&model.acceptedGap!==undefined,payerId:model.payerId,allocation:model.allocation});}
for(const [style,text] of [
 ['English','Paneer ₹500 Asha owes 200 and Kabir owes the rest; total 500; paid by Meera'],
 ['Hinglish','Panir 500 rupaye Asha ka 200 aur Kabir ka baaki; total 500; paid by Meera'],
 ['Hindi','पनीर ५०० रुपये आशा का २०० और कबीर का बाकी; कुल ५००; paid by Meera']
])test('spoken invoice with exact shares and a non-eating payer · '+style,()=>{
 const model=say(text),p=plan(model);assert.equal(p.total,50000);assert.deepEqual(p.draft.split.entries,[{memberId:'a',amount:20000},{memberId:'k',amount:30000}]);assert.equal(model.payerId,'m');
 assert.ok(receiptMatches({...p.draft,paidById:'m',shares:p.draft.split.entries},['a','k','m']));
 const net=balances({groups:[group],expenses:[{...p.draft,groupId:group.id,paidById:'m',shares:p.draft.split.entries}]},group.id);assert.equal(net.reduce((n,p)=>n+p.net,0),0);assert.equal(net.find(p=>p.id==='m').net,50000);
});
test('one voice turn combines different item participants, ratio shares, proportional GST and exact reconciliation',()=>{
 const m=say('Add paneer 500 split between Asha and Kabir in ratio 2:1; add rice 200 split equally between everyone; GST 5% on food; total 735; paid by Asha');
 const p=plan(m);assert.deepEqual(p.draft.split.entries,[{memberId:'a',amount:42000},{memberId:'k',amount:24501},{memberId:'m',amount:6999}]);assert.equal(p.gap,0);
 assert.ok(receiptMatches({...p.draft,paidById:'a',shares:p.draft.split.entries},['a','k','m']));
});
for(const [words,amounts] of [
 ['equally between everyone',[3334,3333,3333]],
 ['Asha owes 20 and Kabir owes 30 and Meera owes the rest',[2000,3000,5000]],
 ['Asha pays 50% and Kabir pays 25% and Meera pays 25%',[5000,2500,2500]],
 ['between Asha and Kabir in ratio 3:1',[7500,2500]]
])test('whole-bill allocation · '+words,()=>{
 const m=say('Add dosa 100; split the whole bill '+words+'; paid by Asha'),p=plan(m);assert.deepEqual(p.draft.split.entries.map(e=>e.amount),amounts);assert.ok(p.draft.receipt.allocation);
});
test('whole-bill rounding is computed once, and later item-level changes require an explicit switch',()=>{
 let m=say('Add tea 0.01; add coffee 0.01; split whole bill equally between Asha and Kabir; paid by Asha');
 assert.deepEqual(plan(m).draft.split.entries.map(e=>e.amount),[1,1]);
 assert.match(invoiceTurn('tea split equally between Kabir and Meera',m,{actorId:'a'}).question,/whole bill allocation/);
 m=say('split by items; tea split equally between Kabir and Meera; coffee split equally between Asha and Kabir',m);
 assert.equal(plan(m).shares.reduce((s,p)=>s+p.amount,0),2);
});
test('spoken corrections preserve unrelated lines and do not reset an unequal split',()=>{
 let m=say('Add paneer 500 split between Asha and Kabir in ratio 2:1; add rice 200 split equally between everyone; paid by Asha');
 const rice=structuredClone(m.lines[1]);m=say('paneer 600 kar do',m);assert.deepEqual(m.lines[1],rice);assert.equal(m.lines[0].split.method,'shares');assert.equal(m.lines[0].amount,60000);
});
test('a failed later clause rolls back every change in that voice turn',()=>{
 const m=say('Add rice 200 split equally between everyone; paid by Asha'),before=structuredClone(m);
 const read=invoiceTurn('rice 300; paneer 500 split between Unknown and Asha',m,{actorId:'a'});assert.ok(read.question);assert.equal(read.model,null);assert.deepEqual(m,before);
});
test('new shared invoices require explicit participants',()=>{
 const m=say('Add paneer 400; total 400; paid by Asha');assert.equal(plan(m).draft,null);assert.match(plan(m).questions[0].name,/paneer/);
 const decided=say('split whole bill equally between everyone',m);assert.ok(plan(decided).draft);
});
test('duplicate item names ask for one line and explicit add-another retains both',()=>{
 let m=say('Add paneer 300 split equally between everyone; add another paneer 500 split equally between everyone; paid by Asha');
 assert.equal(m.lines.length,2);assert.match(invoiceTurn('paneer 400',m,{actorId:'a'}).question,/Which/);
 m=say('second paneer 600',m);assert.deepEqual(m.lines.map(l=>l.amount),[30000,60000]);
 assert.match(invoiceTurn('add paneer 700',m,{actorId:'a'}).question,/Which|another/);
});
test('numbered item names and pack sizes keep the explicit monetary amount',()=>{
 const m=say('Add chicken 65 worth 400 split equally between everyone; add water 500ml ₹20 split equally between everyone; paid by Asha');
 assert.deepEqual(m.lines.map(l=>l.amount),[40000,2000]);assert.match(m.lines[0].name,/65/);assert.match(m.lines[1].name,/500ml/);
});
test('scoped tax is recalculated from current lines and cannot silently apply to a different scope',()=>{
 let m=say('Add paneer 400 split equally between everyone; GST 5% on food; paid by Asha');m=say('paneer 600',m);
 assert.equal(plan(m).chargesTotal,3000);
 const vat=invoiceTurn('VAT 50 on drinks',m,{actorId:'a'});assert.match(vat.question,/scope|matching items/);
 assert.throws(()=>shareReceipt({items:[{name:'Dosa',amount:100,tag:'VEG',people:['a']}],charges:[{name:'VAT',amount:5,scope:'ALCOHOL'}]},['a'],'a'),/scope/);
});
test('discount is explicit, reconciles exactly and cannot conceal a different printed total',()=>{
 const m=say('Add dosa 100 split equally between everyone; discount 10; total 90; paid by Asha');assert.equal(plan(m).total,9000);assert.equal(plan(m).draft.receipt.adjustment,-1000);
 assert.match(invoiceTurn('Add dosa 100 split equally between everyone; discount 10; total 80; paid by Asha',fresh(),{actorId:'a'}).question,/reconcile/);
});
test('mismatched totals and OCR quantity checks block a save until corrected explicitly',()=>{
 let m=say('Add dosa 400 split equally between everyone; total 500; paid by Asha');assert.equal(plan(m).draft,null);
 m.lines[0].check=true;m=say('total 400',m);assert.equal(plan(m).draft,null);assert.equal(plan(m).questions[0].code,'amount');
 m=say('dosa 400',m);assert.ok(plan(m).draft);
});
for(const words of ['If Asha paid 100, add tea 100','Maybe add tea 100','Do not add rice 500','Add paneer -500','GST -20','Refund Asha 100','Rohan ko wapas 100','Add tea 100 dollars','paid by Asha; paid by Kabir','total 500; total 600','paneer 500 Asha pays 70% and Kabir pays 50%','paneer 500 Asha owes 200','paneer 500 split equally between Unknown and Asha'])test('unsafe or ambiguous invoice turn stays unchanged · '+words,()=>{
 const m=fresh(),before=structuredClone(m),r=invoiceTurn(words,m,{actorId:'a'});assert.ok(r.question,words);assert.equal(r.model,null);assert.deepEqual(m,before);
});
test('explicit self-correction replaces a prior total and payer without making two bills',()=>{
 const m=say('Add tea 100 split equally between everyone; total 100; actually total 100; paid by Asha; actually paid by Kabir');assert.equal(m.payerId,'k');assert.equal(m.lines.length,1);
});
test('generated unequal invoices and tax always reconcile to the paisa',()=>{
 for(let total=1;total<200;total++){
  const items=[{name:'Meal',amount:total,tag:'VEG',people:['a','k','m'],split:{method:'shares',entries:[{memberId:'a',weight:3},{memberId:'k',weight:2},{memberId:'m',weight:1}]}}];
  const p=planReceipt({items,people:['a','k','m'],charges:[{name:'Tax',amount:17,scope:'FOOD'}],payerId:'a'});
  assert.equal(p.shares.reduce((s,p)=>s+p.amount,0),total+17);assert.ok(receiptMatches({...p.draft,paidById:'a',shares:p.draft.split.entries},['a','k','m']));
 }
});

test('conversational conjunctions and comma-formatted rupees do not split a monetary value',()=>{
 const m=say('Add meal Rs. 1,200 and rice 200 and GST 70 and total 1470 and paid by Asha; split whole bill equally between everyone');assert.equal(m.lines.length,3);assert.equal(plan(m).total,147000);assert.deepEqual(plan(m).draft.split.entries.map(e=>e.amount),[49000,49000,49000]);
});
test('an agreed exact whole-bill allocation uses the discounted, reconciled payable total',()=>{
 const m=say('Add meal 100; discount 10; total 90; split whole bill Asha owes 40 and Kabir owes 50; paid by Meera');assert.equal(plan(m).total,9000);assert.deepEqual(plan(m).draft.split.entries.map(e=>e.amount),[4000,5000]);
});


test('clearing an explicit invoice consumer set never restores automatic participants',()=>{
 const p=planReceipt({items:[{id:'tea',name:'Tea',amount:10000,tag:'VEG',people:[]}],people:['a','k'],payerId:'a'});
 assert.equal(p.draft,null);assert.equal(p.shares,null);assert.equal(p.questions[0].name,'Tea');
});
test('spoken item consumers can be selected before meal attendance is filled',()=>{
 const m=say('Add paneer 500; Paneer only Asha ate; paid by Kabir');
 assert.deepEqual(m.lines[0].people,['a']);assert.deepEqual(m.people,['a']);assert.deepEqual(plan(m).draft.split.entries,[{memberId:'a',amount:50000}]);
});
