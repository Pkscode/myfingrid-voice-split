import {test} from 'node:test';
import assert from 'node:assert/strict';
import {seedState,commitGroup,commitDraft,validateState,balances,canonicalJson} from '../public/domain.js';
import {VoiceFlow,namedGroup} from '../public/conversation.js';
import {load,persist,STORAGE_KEY} from '../public/storage.js';
const command={requestId:'create-a',name:'Weekend [May]',memberNames:['Priya','Rahul Sharma','Rahul Singh']};
test('new groups persist immutably and replay without duplication or balance changes',()=>{
  const old=seedState(),before=structuredClone(old),next=commitGroup(old,command);
  assert.deepEqual(old,before);assert.equal(next.groups.length,4);assert.deepEqual(next.expenses,old.expenses);assert.deepEqual(balances(next,'flat'),balances(old,'flat'));
  assert.deepEqual(balances(next,'group-create-a').map(m=>m.net),[0,0,0]);validateState(next);assert.strictEqual(commitGroup(next,command),next);
  assert.throws(()=>commitGroup(next,{...command,name:'Changed request'}));
});
test('group names, distinct full member names and stable identifiers are validated',()=>{
  for(const bad of [{name:' '},{name:'x'.repeat(61)},{name:'Flatmates'},{memberNames:[]},{memberNames:['Only one']},{memberNames:['Priya',' priya ']},{memberNames:['Me','Priya']},{memberNames:['Everyone','Priya']},{memberNames:['Priya','']},{memberNames:Array.from({length:21},(_,i)=>'Name '+i)}])assert.throws(()=>commitGroup(seedState(),{...command,...bad}));
  const s=commitGroup(seedState(),command);
  for(const mutate of [g=>g.members[0].id='you',g=>g.name='Flatmates',g=>g.type='unknown',g=>g.members.push(g.members[0])]){
    const bad=structuredClone(s);mutate(bad.groups[3]);assert.throws(()=>validateState(bad));
  }
});
test('voice identities and duplicate names are scoped to a custom group; names are literal, not regex',()=>{
  const s=commitGroup(seedState(),command),g=s.groups[3],actors=new Map();
  assert.equal(namedGroup('What do I owe in Weekend [May]?',s.groups).id,g.id);
  const f=new VoiceFlow({groups:s.groups,groupId:g.id,actors,requestId:'custom-expense'});
  f.choose(g.members[0].id);f.submit('Rahul paid 900 rupees for tea. Split equally between Rahul Sharma, Rahul Singh and me.');assert.equal(f.session.field,'payer');f.choose(g.members[1].id);assert.equal(f.phase,'preview');assert.equal(f.draft.actorId,g.members[0].id);
  const next=commitDraft(s,f.submit('confirm expense').draft);assert.equal(next.expenses.at(-1).groupId,g.id);assert.deepEqual(next.expenses.at(-1).shares.map(x=>x.amount),[30000,30000,30000]);assert.deepEqual(balances(next,'flat'),balances(s,'flat'));validateState(next);
});
test('custom groups round-trip through JSONB key ordering and local persistence',()=>{
  const s=commitGroup(seedState(),command),json=canonicalJson(s),db={raw:null,getItem(){return this.raw;},setItem(_key,value){this.raw=value;}};
  validateState(JSON.parse(json));persist(db,JSON.parse(json),null);assert.equal(load(db).state.groups[3].name,command.name);assert.equal(STORAGE_KEY,'myfingrid-voice-split:v1');
});
test('failed group writes leave stored data untouched and can retry with stable member IDs',()=>{
  const s=seedState(),raw=JSON.stringify(s),next=commitGroup(s,command),db={getItem:()=>raw,setItem(){throw Error('quota');}};
  assert.throws(()=>persist(db,next,raw));assert.equal(db.getItem(STORAGE_KEY),raw);assert.deepEqual(commitGroup(s,command).groups[3],next.groups[3]);
  assert.throws(()=>persist({getItem:()=>JSON.stringify({...s,revision:1}),setItem(){assert.fail('stale write');}},next,raw));
});
test('a known custom group can be named directly in a balance question',()=>{
  const s=commitGroup(seedState(),{requestId:'house',name:'Housemates',memberNames:['Priya','Rahul Sharma']}),g=s.groups[3];
  const f=new VoiceFlow({groups:s.groups,groupId:'flat',actors:new Map([[g.id,g.members[0].id]]),requestId:'balance'});
  const action=f.submit('What do I owe in Housemates?');assert.equal(action.balance,true);assert.equal(action.groupId,g.id);
});
