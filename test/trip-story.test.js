import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceFlow,workspaceIntent,commitWorkspaceExpense} from '../public/workspace-voice.js';
import {seedState,validateState,validateDraft} from '../public/domain.js';
import {prepareWords} from '../public/auto-language.js';
import {selfNamed} from '../public/language.js';
import {amountIn} from '../public/numbers.js';
import {begin} from '../public/conversation.js';
import {toDevanagari} from '../public/hinglish.js';
import {validateInterpretation} from '../public/ai-fields.js';

// The owner's sentence (9 December 2026), exactly as the browser heard it.
const SPOKEN='main Abhi Ek trip per ja raha hun Guwahati Tyagi ke sath uske liye ek naya group Banega aur sath mein 3000 ka kharcha hua hai jo ki main yani ki Sahu ne kiya hai';
const fixture=(language='hinglish')=>{const state=seedState(),f=new WorkspaceFlow({state,groups:state.groups,groupId:'flat',actors:new Map(),requestId:'trip-story',language});f.language=language;return f;};
const names=f=>id=>f.group.members.find(m=>m.id===id)?.name;
function review(text,language){
  const f=fixture(language);const action=f.submit(text);
  return {f,action,name:names(f)};
}

test('a trip story creates the group, its members, the speaker and an equal first expense',()=>{
  assert.deepEqual(workspaceIntent(SPOKEN),{kind:'group',name:'Guwahati Trip',names:'Sahu, Tyagi',expenseText:'3000 ka kharcha hua hai jo ki main yani ki Sahu ne kiya hai',speaker:'Sahu',askSelf:false,label:'Guwahati trip'});
  const {f,action,name}=review(prepareWords(SPOKEN,{spoken:true}).text);
  assert.deepEqual(action,{preview:true});assert.equal(f.phase,'preview',f.detail);
  assert.equal(f.operation.name,'Guwahati Trip');assert.deepEqual(f.operation.memberNames,['Sahu','Tyagi']);
  const d=f.draft;
  assert.equal(d.amount,300000);assert.equal(d.description,'Guwahati trip');assert.equal(d.method,'equal');
  assert.equal(name(d.paidById),'Sahu');assert.equal(name(d.actorId),'Sahu');assert.deepEqual(d.participants.map(name),['Sahu','Tyagi']);
  assert.deepEqual(validateDraft(d,f.groups).map(s=>[name(s.memberId),s.amount]),[['Sahu',150000],['Tyagi',150000]]);
  // Nothing is saved until the one combined confirmation; then the group and its expense are saved together.
  assert.equal(f.ledger.groups.length,3);
  const saved=f.submit('confirm expense');assert.equal(saved.save,true);
  const next=commitWorkspaceExpense(f.ledger,f.operation,saved.draft);validateState(next);
  assert.equal(next.groups.at(-1).name,'Guwahati Trip');assert.equal(next.expenses.at(-1).amount,300000);
});

test('the same story from the Hindi recognizer, in English, and with the speaker named first',()=>{
  const hindi=prepareWords('मैं अभी एक ट्रिप पर जा रहा हूं गुवाहाटी त्यागी के साथ उसके लिए एक नया ग्रुप बनेगा और साथ में 3000 का खर्चा हुआ है जो कि मैं यानी कि साहू ने किया है',{spoken:true});
  const cases=[
    [hindi.text,hindi.language,'Guvaahaati Trip',['Saahoo','Tyaagi'],'Saahoo',300000],
    ['I\'m going on a trip to Goa with Rahul and Priya, create a new group. I, Asha, paid 3000 rupees for the hotel','en','Goa Trip',['Asha','Rahul','Priya'],'Asha',300000],
    ['naya group banao, main yani ki Sahu Tyagi ke saath Guwahati trip par ja raha hun, 3000 ka kharcha maine kiya','hinglish','Guwahati Trip',['Sahu','Tyagi'],'Sahu',300000],
    ['Mera naam Asha hai, main Kabir aur Meera ke saath Manali trip pe hun, iske liye naya group banega, 2000 rupaye maine diye','hinglish','Manali Trip',['Asha','Kabir','Meera'],'Asha',200000],
  ];
  for(const [text,language,group,members,payer,amount] of cases){
    const {f,name}=review(text,language);
    assert.equal(f.phase,'preview',`${text}: ${f.message} ${f.detail}`);
    assert.equal(f.operation.name,group,text);assert.deepEqual(f.operation.memberNames,members,text);
    assert.equal(name(f.draft.paidById),payer,text);assert.equal(name(f.draft.actorId),payer,text);assert.equal(f.draft.amount,amount,text);
    assert.deepEqual(f.draft.participants.map(name),members,text);
  }
});

test('a story that names only the friend asks for the speaker’s own name; clear names are unchanged',()=>{
  const {f}=review('Main Rahul ke saath Goa ja raha hun, naya group banao. 1200 ka kharcha maine kiya');
  assert.equal(f.mode,'group');assert.equal(f.actionField,'members');assert.equal(f.operation.name,'Goa');assert.deepEqual(f.operation.memberNames,['Rahul']);
  assert.equal(f.detail,'Add your own name too.');assert.equal(f.ledger.groups.length,3);
  // A group name that is already a name stays as said (existing behaviour).
  assert.equal(workspaceIntent('Bengaluru trip ka naya group banao, usme Piyush aur Tyagi honge').name,'Bengaluru trip');
  assert.equal(workspaceIntent('Picnic group banao Asha aur Kabir ke saath').name,'Picnic');
});

test('self-naming, relative-clause payers and “N ka kharcha” amounts',()=>{
  assert.deepEqual(selfNamed('jo ki main yani ki Sahu ne kiya hai'),{name:'Sahu',start:6,end:23});
  assert.equal(selfNamed('I, Asha, paid 3000')?.name,'Asha');
  assert.equal(selfNamed('mera naam Asha hai')?.name,'Asha');
  assert.equal(selfNamed('main yani ki Piyush Sahu ne diye')?.name,'Piyush Sahu');
  assert.equal(selfNamed('main yani ki Sahu Tyagi ke saath')?.name,'Sahu');
  for(const text of ['main Goa ja raha hun','Hi, Rahul','main yani ki ne'])assert.equal(selfNamed(text),null,text);
  assert.equal(amountIn('3000 ka kharcha hua'),300000);assert.equal(amountIn('500 ka bill'),50000);
  // A bare number with no money cue is still not a total.
  assert.equal(amountIn('Sahu ne 3000 diye'),null);
  const state=seedState();
  const read=text=>begin(text,'flat',state.groups,'payer',null,'you').draft;
  assert.equal(read('900 ka bill jo ki Rahul Sharma ne diya, sab mein barabar')._payer,'Rahul Sharma');
  assert.equal(read('2000 rupaye maine diye dinner ke liye, sab mein barabar')._payer,'me');
  assert.equal(read('600 ka kharcha jo main yani ki Priya ne kiya chai ke liye, sab mein barabar')._payer,'Priya');
});

test('in an existing group, “main yani ki X” makes X the speaker and the payer',()=>{
  const state=seedState(),f=new WorkspaceFlow({state,groups:state.groups,groupId:'trip',actors:new Map(),requestId:'existing',language:'hinglish',contextGroup:true});
  f.submit('900 ka kharcha hua chai ke liye jo ki main yani ki Asha ne kiya, sab mein barabar');
  const name=names(f);
  assert.equal(f.phase,'preview',f.detail);assert.equal(name(f.actorId),'Asha');assert.equal(name(f.draft.paidById),'Asha');assert.equal(f.draft.participants.length,3);
});

test('the AI may build the trip name from spoken words and name the self-identified speaker',()=>{
  const expense={sourceText:'3000 ka kharcha hua hai jo ki main yani ki Sahu ne kiya hai',amountText:'3000',description:null,payerText:'Sahu',participantTexts:null,splitMethod:null,shares:null,dateText:null};
  const value={kind:'create_group',groupName:'Guwahati Trip',memberNames:['Sahu','Tyagi'],speakerText:'Sahu',expenses:[expense]};
  const checked=validateInterpretation(structuredClone(value),SPOKEN);
  assert.equal(checked.groupName,'Guwahati Trip');assert.equal(checked.speakerText,'Sahu');
  // A word that was never said is still refused.
  assert.throws(()=>validateInterpretation({...structuredClone(value),groupName:'Shillong Trip'},SPOKEN),/group name was not in your words/u);
  // Applied to the flow, the AI proposal gives the same reviewed result as the rules.
  const f=fixture(),name=names(f);
  f.receiveInterpretation(checked,SPOKEN,f.ticket());
  assert.equal(f.phase,'preview',f.detail);assert.equal(f.operation.name,'Guwahati Trip');
  assert.equal(name(f.draft.paidById),'Sahu');assert.equal(name(f.draft.actorId),'Sahu');
  assert.deepEqual(validateDraft(f.draft,f.groups).map(s=>s.amount),[150000,150000]);
});

test('the Hindi line shows Latin words in Devanagari and leaves Devanagari as it is',()=>{
  assert.equal(toDevanagari(SPOKEN),'मैं अभी एक ट्रिप पर जा रहा हूँ गुवाहाटी त्यागी के साथ उसके लिए एक नया ग्रुप बनेगा और साथ में 3000 का खर्चा हुआ है जो कि मैं यानी कि साहू ने किया है');
  assert.equal(toDevanagari('Maine 150 rupaye chai ke liye diye.'),'मैंने 150 रुपये चाय के लिए दिए।');
  assert.equal(toDevanagari('मैं trip पर हूं, 4500.50 diye'),'मैं ट्रिप पर हूं, 4500.50 दिए');
  // Words outside the list are spelled letter by letter.
  assert.equal(toDevanagari('Kunal booking'),'कुनल बूकिंग');
});
