import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync,sign} from 'node:crypto';
import {planReceipt} from '../public/receipt-split.js';
import {expenseCommand,expenseShares} from '../public/shared-expense-rules.js';
import {mapReceipt,mapSplit,itemFromRow} from '../public/shared-expense-review.js';
import {handlePersonalGroups} from '../lib/personal-groups-endpoint.js';
const G=randomUUID(),ids=Array.from({length:4},()=>randomUUID()),profiles=ids.map(()=>randomUUID());
const group={id:G,name:'Fictional bill',version:3,invites:[],members:ids.slice(0,3).map((id,i)=>({id,profileId:profiles[i],handle:'fixture_'+i}))};
function invoice(){const p=planReceipt({items:[{name:'Meal',amount:50000,tag:'VEG',people:ids.slice(0,2),split:{method:'percent',entries:[{memberId:ids[0],basisPoints:4000},{memberId:ids[1],basisPoints:6000}]}}],people:ids.slice(0,3),payerId:ids[2]});return {description:'Dinner',amount:p.total,date:'2026-12-13',paidById:ids[2],participants:p.draft.participants,split:p.draft.split,receipt:p.draft.receipt};}
const command=item=>({action:'saveExpenses',groupId:G,version:3,requestId:randomUUID(),items:[item]});
test('shared invoice maps profile identities to joined members without losing line allocations',()=>{
 const item=invoice(),profile=id=>profiles[ids.indexOf(id)];
 const row={description:item.description,date:item.date,amountText:'500',payer:profile(item.paidById),participants:item.participants.map(profile),split:mapSplit(item.split,profile),receipt:mapReceipt(item.receipt,profile)};
 assert.deepEqual(itemFromRow(row,group),item);assert.deepEqual(expenseCommand(command(item)).items[0].receipt,item.receipt);
 assert.deepEqual(expenseShares(item,G,ids.slice(0,3)).map(s=>s.amount),[20000,30000]);
 row.amountText='600';assert.throws(()=>itemFromRow(row,group),/amounts|total|invoice|split/i);
});
test('shared invoice cannot save altered evidence, a changed scope, or an invitation without a financial participant ID',()=>{
 for(const change of [item=>item.receipt.items[0].amount++,item=>item.receipt.items[0].people.push(ids[3]),item=>item.receipt.items[0].split.entries[0].basisPoints=9000]){
  const item=invoice();change(item);assert.throws(()=>expenseCommand(command(item)),/invoice/i);
 }
 const item=invoice(),profile=id=>profiles[ids.indexOf(id)];
 const row={description:item.description,date:item.date,amountText:'500',payer:profiles[2],participants:[profiles[0],profiles[3]],split:null,receipt:mapReceipt(item.receipt,profile)};
 assert.throws(()=>itemFromRow(row,{...group,invites:[{profileId:profiles[3]}]}),/acceptance/);
});
const pair=generateKeyPairSync('rsa',{modulusLength:2048}),NOW=Date.UTC(2026,11,13),HOST='invoice.clerk.accounts.dev',ORIGIN='https://voicesplit.example';
const env={CLERK_SECRET_KEY:'fictional-only',CLERK_PUBLISHABLE_KEY:'pk_test_'+Buffer.from(HOST+'$').toString('base64')};
function token(){const parts=[{alg:'RS256',kid:'invoice'},{sub:'user_InvoiceFixture',iss:'https://'+HOST,azp:ORIGIN,exp:NOW/1000+60}].map(p=>Buffer.from(JSON.stringify(p)).toString('base64url'));return parts.join('.')+'.'+sign('RSA-SHA256',Buffer.from(parts.join('.')),pair.privateKey).toString('base64url');}
const request=body=>new Request(ORIGIN+'/api/personal-groups',{method:'POST',headers:{Origin:ORIGIN,Authorization:'Bearer '+token(),'Content-Type':'application/json'},body:JSON.stringify(body)});
const options=database=>({env,now:NOW,keys:async()=>pair.publicKey,database,logger:()=>{}});
test('the authenticated endpoint checks the actual group and recomputes shared invoice shares before writing',async()=>{
 const calls=[],logs=[],item=invoice();
 const response=await handlePersonalGroups(request(command(item)),{...options({personalGroups:async(actor,body)=>{calls.push({actor,body});return body.action==='ledger'?{group,expenses:[]}:{groupId:G};}}),logger:l=>logs.push(l)});
 assert.equal(response.status,200);assert.deepEqual(calls.map(c=>c.body.action),['ledger','saveExpenses']);assert.ok(calls.every(c=>c.actor==='user_InvoiceFixture'));
 assert.deepEqual(calls[1].body.items[0].shares,expenseShares(item,G,ids.slice(0,3)));assert.deepEqual(calls[1].body.items[0].receipt,item.receipt);
 assert.ok(!JSON.stringify(logs).includes('Meal'));
});
test('foreign zero-share consumers are rejected against authoritative membership',async()=>{
 const plan=planReceipt({items:[{name:'Tea',amount:1,tag:'VEG',people:[ids[0],ids[3]]}],people:[ids[0],ids[3]],payerId:ids[0]});
 const item={description:'Tea',amount:1,date:'2026-12-13',paidById:ids[0],participants:plan.draft.participants,split:plan.draft.split,receipt:plan.draft.receipt};
 let writes=0;const response=await handlePersonalGroups(request(command(item)),options({personalGroups:async(_,c)=>{if(c.action==='ledger')return {group};writes++;}}));
 assert.equal(response.status,400);assert.equal(writes,0);
});
test('authoritative provisional participants can share an invoice without client-invented identities',async()=>{
 const provisional={...group,members:[group.members[0],group.members[2]],guests:[{...group.members[1],pending:true}],invites:[{profileId:profiles[1],handle:group.members[1].handle}]};
 const item=invoice(),calls=[];
 const response=await handlePersonalGroups(request(command(item)),options({personalGroups:async(_,body)=>{calls.push(body);return body.action==='ledger'?{group:provisional,expenses:[]}:{groupId:G};}}));
 assert.equal(response.status,200);assert.equal(calls.length,2);
 assert.deepEqual(calls[1].items[0].shares,expenseShares(item,G,ids.slice(0,3)));
 const profile=id=>profiles[ids.indexOf(id)];
 assert.deepEqual(itemFromRow({description:item.description,date:item.date,amountText:'500',payer:profile(item.paidById),participants:item.participants.map(profile),split:mapSplit(item.split,profile),receipt:mapReceipt(item.receipt,profile)},provisional),item);
});
