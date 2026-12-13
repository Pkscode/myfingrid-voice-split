import test from 'node:test';
import assert from 'node:assert/strict';
import {createSettlementControls,settlementMovements} from '../public/shared-settlement-ui.js';
import {sharedRequest} from '../public/shared-group-rules.js';
import {serviceDatabase} from '../lib/supabase-server.js';
class Node{
  constructor(tag,text=''){this.tag=tag;this.textContent=text;this.children=[];this.value='';}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  all(){return [this,...this.children.flatMap(n=>n.all())];}
}
function fixture(role='recipient',pending=[]){
  const body=new Node('div'),status=new Node('p'),writes=[];
  const members=['payer','recipient','other'].map(handle=>({id:crypto.randomUUID(),profileId:crypto.randomUUID(),handle}));
  const transfer={fromId:members[0].id,toId:members[1].id,amount:55000};
  const m={owner:members.find(p=>p.handle===role).profileId,group:{id:crypto.randomUUID(),version:3,members},settlements:pending,shareQr:false};
  let fail=false,current=true,gate=null,failureStatus=null;
  const el=(t,s)=>new Node(t,s),button=(s,fn)=>{const n=el('button',s);n.onclick=fn;return n;};
  const controls=createSettlementControls({doc:{addEventListener(){}},client:{async call(cmd){writes.push(structuredClone(cmd));if(gate)await gate;if(fail){fail=false;throw Object.assign(Error('Connection lost'),failureStatus?{status:failureStatus}:{});}}},body,status,active:()=>current,button,el,uuid:()=>crypto.randomUUID(),load:async()=>true,lock:(m,s)=>{m.saving=s;}});
  const find=s=>body.all().find(n=>n.tag==='button'&&n.textContent===s);
  return {m,transfer,controls,writes,body,status,find,fail(status){fail=true;failureStatus=status;},hold(){let release;gate=new Promise(resolve=>{release=resolve;});return release;},close(){current=false;}};
}
test('only the two involved accepted members get their direction of settlement action',()=>{
  for(const role of ['payer','recipient','other']){
    const f=fixture(role);f.controls.render(f.m,[f.transfer]);
    assert.equal(Boolean(f.find('Settle ₹550')),role==='payer');assert.equal(Boolean(f.find('Record received ₹550')),role==='recipient');
  }
  const f=fixture();f.m.group.members[0].pending=true;f.controls.render(f.m,[f.transfer]);assert.equal(f.find('Record received ₹550'),undefined);
});
test('recipient reviews person and partial amount; no write occurs until explicit confirmation',async()=>{
  const f=fixture();f.controls.render(f.m,[f.transfer]);f.find('Record received ₹550').onclick();assert.equal(f.writes.length,0);
  const input=f.body.all().find(n=>n.tag==='input');input.value='50.25';input.oninput();
  await f.find('Confirm received').onclick();assert.equal(f.writes.length,1);
  assert.deepEqual({...f.writes[0],requestId:null},{action:'recordReceipt',groupId:f.m.group.id,version:3,fromId:f.transfer.fromId,amount:5025,requestId:null});
  assert.deepEqual(sharedRequest(f.writes[0]),f.writes[0]);
});
test('zero, negative and over-balance receipts do not write, unknown-result retries keep the same request',async()=>{
  const f=fixture();f.controls.received(f.m,f.transfer);const input=f.body.all().find(n=>n.tag==='input');
  for(const amount of ['0','-1','551']){input.value=amount;await f.find('Confirm received').onclick();assert.equal(f.writes.length,0);}
  input.value='100';f.fail();await f.find('Confirm received').onclick();assert.equal(input.disabled,true);
  await f.find('Confirm received').onclick();assert.deepEqual(f.writes[0],f.writes[1]);
  f.close();await f.find('Confirm received').onclick();assert.equal(f.writes.length,2);
});
test('a payer cannot open recipient confirmation, a pending report keeps its existing answer controls',()=>{
  const f=fixture('payer');assert.equal(f.controls.received(f.m,f.transfer),false);
  const r=fixture();r.m.settlements=[{...r.transfer,id:crypto.randomUUID(),status:'pending'}];r.controls.render(r.m,[r.transfer]);
  assert.equal(r.find('Record received ₹550'),undefined);assert.ok(r.find('Confirm received'));assert.ok(r.find('Not received'));
  assert.deepEqual(settlementMovements(r.m.settlements,r.m.group.id),[]);
  r.m.settlements[0].status='confirmed';assert.equal(settlementMovements(r.m.settlements,r.m.group.id).length,1);
});
test('receipt requests cannot supply the recipient/actor or fractional paise',()=>{
  const f=fixture(),cmd={action:'recordReceipt',groupId:f.m.group.id,version:3,fromId:f.transfer.fromId,amount:1,requestId:crypto.randomUUID()};
  for(const patch of [{toId:f.transfer.toId},{actorId:f.m.owner},{amount:1.1},{amount:0},{amount:-1},{fromId:'not-a-member'}])assert.throws(()=>sharedRequest({...cmd,...patch}));
});


test('a double confirmation while the response is pending sends exactly one receipt',async()=>{
  const f=fixture();f.controls.received(f.m,f.transfer);const release=f.hold();
  const first=f.find('Confirm received').onclick();
  await f.find('Confirm received').onclick();assert.equal(f.writes.length,1);
  release();await first;assert.equal(f.m.saving,false);
});
test('a definitive server refusal permits corrected review with a fresh request',async()=>{
  const f=fixture();f.controls.received(f.m,f.transfer);const input=f.body.all().find(n=>n.tag==='input');
  f.fail(409);await f.find('Confirm received').onclick();assert.equal(input.disabled,false);
  input.value='25.50';input.oninput();await f.find('Confirm received').onclick();
  assert.equal(f.writes[1].amount,2550);assert.notEqual(f.writes[0].requestId,f.writes[1].requestId);
});
test('the server database routes a recipient receipt to its dedicated RPC with the verified actor',async()=>{
  const calls=[],env={SUPABASE_URL:'https://jedpanaruusromvzvuzv.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fictional-test-key'};
  const db=serviceDatabase(env,async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return Response.json({groupId:'fixture'});});
  const f=fixture(),command={action:'recordReceipt',groupId:f.m.group.id,version:3,fromId:f.transfer.fromId,amount:5025,requestId:crypto.randomUUID()};
  assert.deepEqual(await db.personalGroups('user_FictionalRecipient',command),{groupId:'fixture'});
  assert.equal(calls.length,1);assert.ok(calls[0].url.endsWith('/rest/v1/rpc/personal_received_payment_request'));
  assert.deepEqual(calls[0].body,{clerk_user:'user_FictionalRecipient',command});
});
