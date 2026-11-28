import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCloudSync} from '../public/cloud-sync.js';
import {seedState,commitDraft,commitMembers} from '../public/domain.js';
const entry=(requestId='a')=>({requestId,groupId:'flat',actorId:'priya',description:'Cloud tea',amount:101,paidById:'priya',participants:['priya','rahul-s'],date:'2026-11-27'});
function fixture(local=null,remote=null){
  let raw=local?JSON.stringify(local):null,known=null,row=remote?{version:1,ledger:remote}:null,status=[],writes=0,restores=0,fail=false;
  const db={async read(){if(fail)throw Error('offline');return structuredClone(row);},async save(ledger,expected){if(fail)throw Error('offline');assert.equal(expected,row?.version??null);row={version:(row?.version||0)+1,ledger:structuredClone(ledger)};writes++;return row.version;}};
  const sync=createCloudSync({remote:db,userId:'guest-a',readLocal:()=>({raw,error:null}),writeLocal(state,expected){assert.equal(expected,raw);raw=JSON.stringify(state);},readMeta:()=>known,writeMeta:value=>known=value,onStatus:s=>status.push(s),onRestore:()=>restores++});
  return {sync,db,get raw(){return raw;},set raw(v){raw=v;},get row(){return row;},set row(v){row=v;},get known(){return known;},set known(v){known=v;},get writes(){return writes;},get restores(){return restores;},get status(){return status;},set fail(v){fail=v;}};
}
test('an empty local demo does not write seed records or drafts to cloud',async()=>{
  const f=fixture();await f.sync.sync();assert.equal(f.writes,0);assert.equal(f.status.at(-1),'ready');
  commitDraft(seedState(),entry());await f.sync.sync();assert.equal(f.writes,0);
});
test('confirmed snapshots back up once, including attribution and exact paise',async()=>{
  const state=commitDraft(seedState(),entry()),f=fixture(state);await f.sync.sync();await f.sync.sync();
  assert.equal(f.writes,1);assert.deepEqual(f.row.ledger,state);assert.equal(f.row.ledger.expenses.at(-1).createdById,'priya');assert.equal(f.status.at(-1),'synced');
  f.raw=JSON.stringify(commitDraft(state,entry('b')));await f.sync.sync();assert.equal(f.row.version,2);assert.equal(f.writes,2);
});
test('schema-2 membership snapshots back up and restore with historical expenses untouched',async()=>{
  const old=commitDraft(seedState(),entry()),expanded=commitMembers(old,{requestId:'members',groupId:'flat',baseVersion:1,memberNames:['Asha Rao']}),f=fixture(expanded);
  await f.sync.sync();assert.deepEqual(f.row.ledger,expanded);assert.deepEqual(f.row.ledger.expenses,old.expenses);
  const restored=fixture(null,f.row.ledger);await restored.sync.sync();assert.deepEqual(JSON.parse(restored.raw),expanded);assert.equal(restored.writes,0);
});
test('a saved guest restores a valid cloud copy without writes, preserving unrelated local changes',async()=>{
  const state=commitDraft(seedState(),entry()),f=fixture(null,state);await f.sync.sync();assert.equal(f.raw,JSON.stringify(state));assert.equal(f.writes,0);assert.equal(f.restores,1);
  f.row={version:2,ledger:commitDraft(state,entry('b'))};await f.sync.sync();assert.equal(f.raw,JSON.stringify(f.row.ledger));assert.equal(f.restores,2);
});
test('offline failures preserve local entries and can retry without duplication',async()=>{
  const state=commitDraft(seedState(),entry()),f=fixture(state);f.fail=true;await f.sync.sync();assert.equal(f.raw,JSON.stringify(state));assert.equal(f.writes,0);assert.equal(f.status.at(-1),'error');
  f.fail=false;await f.sync.sync();assert.equal(f.writes,1);assert.equal(f.row.version,1);
});
test('divergence never overwrites either copy and restore requires the reviewed local snapshot',async()=>{
  const local=commitDraft(seedState(),entry()),remote=commitDraft(seedState(),entry('other')),f=fixture(local,remote);
  await f.sync.sync();assert.equal(f.status.at(-1),'conflict');assert.equal(f.writes,0);assert.equal(f.raw,JSON.stringify(local));assert.deepEqual(f.row.ledger,remote);
  await assert.rejects(()=>f.sync.restore('stale'));assert.equal(f.raw,JSON.stringify(local));
  await f.sync.restore(f.raw);assert.equal(f.raw,JSON.stringify(remote));assert.equal(f.writes,0);
});
test('poisoned cloud data is rejected before restoring or acknowledging it',async()=>{
  const bad=seedState();bad.expenses[0].shares[0].amount++;const f=fixture(null,bad);await f.sync.sync();assert.equal(f.raw,null);assert.equal(f.known,null);assert.equal(f.status.at(-1),'error');
});
test('lost acknowledgments recover by comparing the exact remote snapshot',async()=>{
  const state=commitDraft(seedState(),entry()),f=fixture(state,state);await f.sync.sync();assert.equal(f.writes,0);assert.equal(f.status.at(-1),'synced');assert.equal(f.known.version,1);
});
test('metadata from another guest cannot authorize overwriting their version',async()=>{
  const state=commitDraft(seedState(),entry()),f=fixture(state,seedState());f.known={userId:'guest-b',version:1,raw:JSON.stringify(state)};
  await f.sync.sync();assert.equal(f.status.at(-1),'conflict');assert.equal(f.writes,0);
});
test('Postgres JSONB key reordering does not invalidate records or cause a false backup conflict',async()=>{
  const state=commitDraft(seedState(),entry());
  const sorted=JSON.parse(JSON.stringify(state,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v));
  const f=fixture(state,sorted);await f.sync.sync();assert.equal(f.status.at(-1),'synced');assert.equal(f.writes,0);assert.equal(f.raw,JSON.stringify(state));
});
test('an entry confirmed while the cloud read is in flight is included in the backup',async()=>{
  const first=commitDraft(seedState(),entry()),next=commitDraft(first,entry('second')),f=fixture(first);
  f.db.read=async()=>{f.raw=JSON.stringify(next);return null;};
  await f.sync.sync();assert.deepEqual(f.row.ledger,next);assert.equal(f.status.at(-1),'synced');
});
