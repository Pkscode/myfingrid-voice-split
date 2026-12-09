import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MODE_KEY,loadMode,saveMode,modeCommand} from '../public/mode.js';
import {WorkspaceFlow,workspaceIntent} from '../public/workspace-voice.js';
import {seedState} from '../public/domain.js';
import {prepareWords} from '../public/auto-language.js';
import {interpretationContext} from '../public/ai-fields.js';
import {interpretWithGroq,validateRequest} from '../lib/groq.js';
import {handleInterpretation} from '../lib/interpret-endpoint.js';

const fixture=()=>{const state=seedState();return new WorkspaceFlow({state,groups:state.groups,groupId:'flat',actors:new Map(),requestId:'mode-test'});};
const memoryStorage=(initial={})=>{const values=new Map(Object.entries(initial));return {getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,value),values};};

test('mode voice commands in English, Hinglish and Hindi; whole utterances only',()=>{
  for(const words of ['business mode','Business mode.','khata mode','vyapar mode on karo','switch to business','khata kholo','okay, business mode please','बिज़नेस मोड','खाता मोड खोलो'])assert.equal(modeCommand(words),'khata',words);
  for(const words of ['personal mode','Switch back to personal mode','go to personal','पर्सनल मोड'])assert.equal(modeCommand(words),'personal',words);
  for(const words of ['business','personal','open business','Sharma ka khata kholo','I paid 500 for a business lunch','show activity'])assert.equal(modeCommand(words),null,words);
  for(const spoken of ['बिज़नेस मोड','खाता मोड','पर्सनल मोड']){const text=prepareWords(spoken,{spoken:true}).text;assert.ok(modeCommand(text),`${spoken} → ${text}`);}
});
test('the chosen mode is remembered per device; unknown or unreadable values fall back to Personal',()=>{
  const storage=memoryStorage();assert.equal(loadMode(storage),'personal');
  saveMode(storage,'khata');assert.equal(storage.values.get(MODE_KEY),'khata');assert.equal(loadMode(storage),'khata');
  assert.equal(loadMode(memoryStorage({[MODE_KEY]:'admin'})),'personal');
  assert.equal(loadMode({getItem(){throw Error('blocked');}}),'personal');
  assert.doesNotThrow(()=>saveMode({setItem(){throw Error('full');}},'khata'));
  assert.throws(()=>saveMode(storage,'admin'));
});
test('the voice flow routes mode commands as navigation without AI, and an open draft blocks them',()=>{
  assert.deepEqual(workspaceIntent('business mode'),{kind:'mode',target:'khata'});
  const f=fixture();assert.equal(f.canInterpret('business mode'),false);
  assert.deepEqual(f.submit('business mode'),{navigate:'mode',mode:'khata'});
  const state=seedState(),g=new WorkspaceFlow({state,groups:state.groups,groupId:'flat',contextGroup:true,actors:new Map([['flat','priya']]),requestId:'mode-draft'});
  g.submit('I paid 900 rupees for dinner');assert.equal(g.mode,'expense');assert.ok(g.dirty);
  assert.equal(g.submit('personal mode').navigate,undefined);assert.match(g.message,/Finish or cancel this draft/);
  assert.ok(g.draft,'the draft is kept');
});
test('AI requests carry a mode; the server registry only accepts known modes and keeps the prompt unchanged',async()=>{
  const context={...interpretationContext(fixture()),transcript:'Rahul Sharma paid 900 rupees for dinner. Split equally between Priya and Rahul Sharma.'};
  assert.equal(context.mode,'personal');
  assert.equal(validateRequest({...context,mode:undefined}).mode,'personal');
  assert.throws(()=>validateRequest({...context,mode:'gst'}),error=>error.status===400);
  assert.deepEqual(validateRequest({...context,mode:'khata'}),{mode:'khata',transcript:context.transcript,today:context.today},'Business sends only the words and the date');
  assert.throws(()=>validateRequest({...context,mode:'__proto__'}),error=>error.status===400);
  let sent;
  await interpretWithGroq(context,{apiKey:'test',fetcher:async(_url,options)=>{sent=JSON.parse(options.body);return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({kind:'unknown',groupName:null,memberNames:[],speakerText:null,expenses:[]})}}]});}}).catch(()=>{});
  assert.equal(sent.response_format.json_schema.name,'voice_command');
  assert.equal(JSON.parse(sent.messages[1].content).mode,undefined,'the mode id is routing data, not model input');
  const env={GROQ_API_KEY:'server-key'};
  const response=await handleInterpretation(new Request('http://localhost/api/interpret',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...context,mode:'gst'})}),{env,fetcher:async()=>{throw Error('no provider call expected');},logger:()=>{}});
  assert.equal(response.status,400);
});
