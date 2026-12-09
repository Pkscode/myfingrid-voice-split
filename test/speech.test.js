import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpeech, MAX_RESUMES } from '../public/speech.js';
function fixture(supported=true){
  const instances=[],texts=[],states=[],errors=[],timers=new Map(),spoken=[],previews=[];
  class Recognition{constructor(){instances.push(this);}start(){}stop(){this.stopped=true;}abort(){this.aborted=true;}}
  let timerId=0;const durations=new Map();
  const host={...(supported?{SpeechRecognition:Recognition}:{}),setTimeout(fn,ms){const id=++timerId;timers.set(id,fn);durations.set(id,ms);return id;},clearTimeout(id){timers.delete(id);durations.delete(id);},speechSynthesis:{cancel(){spoken.length=0;},getVoices:()=>[{lang:'en-IN'},{lang:'hi-IN'}],speak:u=>spoken.push(u)},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}}};
  const speech=createSpeech(host,{onText:(...args)=>texts.push(args),onState:s=>states.push(s),onError:e=>errors.push(e),onPreview:(...args)=>previews.push(args)});
  return {host,speech,instances,texts,states,errors,timers,durations,spoken,previews};
}
const result=(text,confidence=.99)=>({resultIndex:0,results:[Object.assign([{transcript:text,confidence}],{isFinal:true})]});
test('each listening turn uses its locale hint, delivers once and stops before text',()=>{
  for(const [lang,locale] of [['en','en-IN'],['hi','hi-IN'],['hinglish','hi-IN'],['auto','hi-IN']]){
    const f=fixture();f.speech.start(lang,'ticket');const r=f.instances[0],late=r.onresult;
    assert.equal(r.lang,locale);late(result('नौ सौ'));assert.deepEqual(f.texts,[['नौ सौ',.99,'ticket']]);assert.ok(r.aborted);assert.equal(f.timers.size,0);
    late(result('confirm expense'));assert.equal(f.texts.length,1);assert.equal(f.states.at(-1),'idle');
  }
});
test('unknown confidence is reviewed and stop cancels all late callbacks',()=>{
  const f=fixture();f.speech.start();f.instances[0].onresult(result('hello',0));assert.equal(f.texts[0][1],null);
  for(const action of [s=>s.stop(),s=>s.dispose(),s=>s.start('hi')]){
    const g=fixture();g.speech.start();const r=g.instances[0],late=r.onresult,err=r.onerror;action(g.speech);late(result('confirm expense'));err({error:'network'});assert.equal(g.texts.length,0);assert.equal(g.errors.length,0);
  }
});
test('denied, missing microphone, network, timeout and unsupported browser preserve typed fallback',()=>{
  for(const error of ['not-allowed','service-not-allowed','language-not-supported','audio-capture','network','no-speech','other']){
    const f=fixture();f.speech.start();f.instances[0].onerror({error});assert.equal(f.errors.length,1);assert.equal(f.texts.length,0);assert.equal(f.timers.size,0);
  }
  const f=fixture();f.speech.start();const late=f.instances[0].onresult;f.timers.get([...f.durations].find(([,ms])=>ms===30000)[0])();late(result('hello'));assert.match(f.errors[0],/30 seconds/);assert.equal(f.texts.length,0);
  const u=fixture(false);u.speech.start();assert.equal(u.speech.supported,false);assert.match(u.errors[0],/unavailable/);
});
test('stop listening collects final words and disposal ignores late speech without producing audio',()=>{
  const f=fixture();f.speech.start();const r=f.instances[0];f.speech.finish();assert.ok(r.stopped);r.onresult(result('final'));assert.equal(f.texts.length,1);
  f.speech.start();const late=f.instances[1].onresult;f.speech.dispose();late(result('confirm expense'));assert.equal(f.texts.length,1);assert.equal(f.spoken.length,0);
  assert.equal(f.speech.speak,undefined);
});
test('a recognition end without words reports a useful fallback instead of silently going idle',()=>{
  const f=fixture();f.speech.start();f.instances[0].onend();assert.equal(f.texts.length,0);assert.match(f.errors[0],/No speech was recognized/);assert.equal(f.states.at(-1),'idle');
});
test('listening requires an audio event and stalled startup recovers without delivering late words',()=>{
  const f=fixture();f.speech.start();const r=f.instances[0],lateAudio=r.onaudiostart,lateText=r.onresult;
  assert.equal(f.states.at(-1),'starting');
  f.timers.get([...f.durations].find(([,ms])=>ms===12000)[0])();
  assert.match(f.errors[0],/did not report microphone capture/);assert.equal(f.states.at(-1),'idle');
  lateAudio();lateText(result('confirm expense'));assert.equal(f.texts.length,0);assert.equal(f.states.at(-1),'idle');assert.equal(f.timers.size,0);
});
test('audio and speech events distinguish capture from a stalled transcription service',()=>{
  for(const heardSpeech of [false,true]){
    const f=fixture();f.speech.start();const r=f.instances[0];r.onaudiostart();
    assert.equal(f.states.at(-1),'listening');assert.equal(f.timers.size,1);
    if(heardSpeech){r.onspeechstart();assert.equal(f.states.at(-1),'speech');}
    r.onaudioend();assert.equal(f.states.at(-1),'processing');
    f.timers.values().next().value();assert.match(f.errors[0],heardSpeech?/Speech was detected/:/Microphone capture started/);assert.equal(f.timers.size,0);
  }
});
test('Stop retains the deadline when Safari never returns final words and ignores late capture events',()=>{
  const f=fixture();f.speech.start();const r=f.instances[0];f.speech.finish();
  assert.equal(f.states.at(-1),'processing');r.onaudiostart();r.onspeechstart();assert.equal(f.states.at(-1),'processing');
  assert.equal(f.timers.size,1);f.timers.values().next().value();assert.equal(f.errors.length,1);assert.equal(f.states.at(-1),'idle');
});

const segments=(...items)=>({resultIndex:0,results:items.map(([text,final=true,confidence=.99])=>Object.assign([{transcript:text,confidence}],{isFinal:final}))});
const beginHold=f=>{f.speech.start('en','hold-ticket',{hold:true});const r=f.instances[0];r.onaudiostart();return r;};
test('hold streams cumulative words without interpreting them, release stops capture and delivers once',()=>{
  const f=fixture(),r=beginHold(f);assert.equal(r.continuous,true);assert.equal(r.interimResults,true);assert.equal(r.lang,'en-IN');
  r.onresult(segments(['Create a group',false]));assert.equal(f.texts.length,0);assert.equal(f.previews.at(-1)[0],'Create a group');
  r.onresult(segments(['Create a group Party with',true],['Priyansh and Piyush',false]));
  r.onresult(segments(['Create a group Party with',true],['Priyansh and Piyush and Shivam',true,.8]));assert.equal(f.texts.length,0);
  const late=r.onresult;f.speech.finish();assert.equal(r.stopped,true);assert.equal(f.states.at(-1),'processing');r.onend();
  assert.deepEqual(f.texts,[['Create a group Party with Priyansh and Piyush and Shivam',.8,'hold-ticket']]);late(segments(['confirm group']));assert.equal(f.texts.length,1);assert.equal(f.timers.size,0);
});
test('release with only interim words or missing final callback forces transcript review',()=>{
  for(const final of [false,true]){const f=fixture(),r=beginHold(f);r.onresult(segments(['confirm expense',final]));f.speech.finish();
    if(final)f.timers.values().next().value();else r.onend();assert.equal(f.texts[0][1],null);assert.equal(f.timers.size,0);
  }
});
test('unknown confidence in any hold segment requires review and duplicate events do not duplicate words',()=>{
  const f=fixture(),r=beginHold(f),event=segments(['group Party',true,.9],['with Priyansh and Piyush',true,0]);r.onresult(event);r.onresult(event);f.speech.finish();r.onend();assert.equal(f.texts[0][0],'group Party with Priyansh and Piyush');assert.equal(f.texts[0][1],null);
});
test('early release or cancellation cannot submit late words',()=>{
  const f=fixture();f.speech.start('en','early',{hold:true});const r=f.instances[0],late=r.onresult;f.speech.finish();assert.match(f.errors[0],/not ready/);late(segments(['confirm expense']));assert.equal(f.texts.length,0);assert.equal(f.timers.size,0);
  const g=fixture(),s=beginHold(g);s.onresult(segments(['confirm expense',false]));const end=s.onend;g.speech.stop();end();assert.equal(g.texts.length,0);
});
test('Safari ending while a button is held preserves captured words for review on release',()=>{
  const f=fixture(),r=beginHold(f);r.onresult(segments(['create a group',true]));r.onend();assert.equal(f.texts.length,0);assert.equal(f.states.at(-1),'restarting');f.speech.finish();assert.equal(f.texts[0][1],null);assert.equal(f.timers.size,0);
});
test('silence and finalization failures stop within bounded deadlines',()=>{
  const f=fixture(),r=beginHold(f);f.speech.finish();f.timers.values().next().value();assert.equal(f.texts.length,0);assert.match(f.errors[0],/after you stopped/);assert.equal(f.timers.size,0);
  const g=fixture(),s=beginHold(g);s.onresult(segments(['a long held command',true]));g.timers.values().next().value();assert.equal(s.aborted,true);assert.equal(g.texts[0][1],null);assert.equal(g.texts.length,1);assert.equal(g.timers.size,0);
});
test('an interrupted recognition service preserves partial words behind the review gate',()=>{
  const f=fixture(),r=beginHold(f);r.onresult(segments(['create a group Party',false]));r.onerror({error:'network'});assert.equal(f.texts[0][0],'create a group Party');assert.equal(f.texts[0][1],null);assert.equal(f.timers.size,0);
});

const fireDuration=(f,ms)=>{const entry=[...f.durations].find(([,duration])=>duration===ms);assert.ok(entry,`missing ${ms} timer`);const callback=f.timers.get(entry[0]);f.timers.delete(entry[0]);f.durations.delete(entry[0]);callback();};
test('held capture has one 90-second deadline and resumes browser sessions without losing or duplicating words',()=>{
 const f=fixture(),first=beginHold(f);assert.ok([...f.durations.values()].includes(90000));assert.ok(![...f.durations.values()].includes(30000));
 first.onresult(segments(['Priyansh paid 900 for dinner',true]));const late=first.onresult;first.onend();assert.equal(f.texts.length,0);assert.equal(f.states.at(-1),'restarting');fireDuration(f,250);
 const second=f.instances[1];second.onaudiostart();late(segments(['stale confirm expense']));second.onresult(segments(['Shivam paid 500 for boating',true]));assert.equal(f.previews.at(-1)[0],'Priyansh paid 900 for dinner Shivam paid 500 for boating');assert.equal([...f.durations.values()].filter(ms=>ms===90000).length,1);
 f.speech.finish();second.onend();assert.equal(f.texts.length,1);assert.equal(f.texts[0][0],'Priyansh paid 900 for dinner Shivam paid 500 for boating');assert.equal(f.texts[0][1],null);assert.match(f.texts[0][3].notice,/paused/);assert.equal(f.timers.size,0);
});
test('release, cancellation and new turns cancel queued service restarts',()=>{
 for(const action of ['release','cancel','new-turn']){const f=fixture(),r=beginHold(f);r.onresult(segments(['partial expense',false]));r.onend();const restart=f.timers.get([...f.durations].find(([,ms])=>ms===250)[0]);if(action==='release')f.speech.finish();else if(action==='cancel')f.speech.stop();else f.speech.start('hi','next',{hold:true});const count=f.instances.length;restart();assert.equal(f.instances.length,count);assert.equal(f.texts.length,action==='release'?1:0);if(action!=='new-turn')assert.equal(f.timers.size,0);}
});
test('the hard hold deadline and transcript limit preserve partial words with a visible cutoff reason',()=>{
 const f=fixture(),r=beginHold(f);r.onresult(segments(['dinner 900 and boating to be sp',false]));fireDuration(f,90000);assert.equal(f.texts.length,1);assert.match(f.texts[0][3].notice,/90-second/);assert.equal(f.texts[0][1],null);assert.equal(f.timers.size,0);
 const g=fixture(),s=beginHold(g);s.onresult(segments(['expense '.repeat(120),false]));assert.equal(g.texts.length,1);assert.ok(g.texts[0][0].length<=800);assert.match(g.texts[0][3].notice,/800-character/);assert.equal(g.timers.size,0);
});
test('a pause mid-recording resumes listening instead of ending it',()=>{
 const f=fixture(),r=beginHold(f);r.onresult(segments(['main abhi ek trip per',true]));
 r.onerror({error:'no-speech'});r.onend();assert.equal(f.texts.length,0);assert.equal(f.states.at(-1),'restarting');fireDuration(f,250);
 // A quiet session that did capture audio is a pause too, so listening resumes again.
 const quiet=f.instances[1];quiet.onaudiostart();quiet.onerror({error:'no-speech'});quiet.onend();assert.equal(f.states.at(-1),'restarting');fireDuration(f,250);
 const next=f.instances[2];next.onaudiostart();next.onresult(segments(['ja raha hun',true]));f.speech.finish();assert.equal(f.states.at(-1),'processing');next.onend();
 assert.equal(f.texts[0][0],'main abhi ek trip per ja raha hun');assert.equal(f.texts[0][1],null);assert.equal(f.errors.length,0);
});
test('service restarts are bounded and an empty restarted session cannot loop or accept late words',()=>{
 const f=fixture();let current=beginHold(f);for(let i=0;i<MAX_RESUMES;i++){current.onresult(segments([`expense ${i}`,true]));current.onend();fireDuration(f,250);current=f.instances.at(-1);current.onaudiostart();}
 current.onresult(segments(['last expense',true]));const late=current.onresult;current.onend();assert.equal(f.states.at(-1),'ended');assert.equal(f.instances.length,MAX_RESUMES+1);late(segments(['late confirm expense']));f.speech.finish();assert.ok(!f.texts[0][0].includes('late'));assert.equal(f.timers.size,0);
 const g=fixture(),first=beginHold(g);first.onresult(segments(['kept words',true]));first.onend();fireDuration(g,250);g.instances[1].onend();assert.equal(g.states.at(-1),'ended');assert.equal(g.instances.length,2);g.speech.finish();assert.equal(g.texts[0][0],'kept words');assert.equal(g.timers.size,0);
});
test('a failed or stalled resumed capture preserves the earlier words and never retries permission errors',()=>{
 for(const cause of ['denied','stalled']){const f=fixture(),r=beginHold(f);r.onresult(segments(['known dinner expense',true]));r.onend();fireDuration(f,250);const resumed=f.instances[1];if(cause==='denied')resumed.onerror({error:'not-allowed'});else fireDuration(f,12000);assert.equal(f.texts.length,1);assert.equal(f.texts[0][0],'known dinner expense');assert.ok(f.texts[0][3].notice);assert.equal(f.instances.length,2);assert.equal(f.timers.size,0);}
});

// Best of three (Phase 10): the browser's top hearings, a pick other than the first goes to word review.
const heard=(alternatives,final=true)=>Object.assign(alternatives.map(([transcript,confidence=0])=>({transcript,confidence})),{isFinal:final});
function chooser(choose){
  const instances=[],texts=[];class Recognition{constructor(){instances.push(this);}start(){}stop(){}abort(){}}
  const host={SpeechRecognition:Recognition,setTimeout:()=>0,clearTimeout(){}};
  const seen=[];const speech=createSpeech(host,{onText:(...args)=>texts.push(args),onState(){},onError(){},choose:(candidates,context)=>{seen.push([candidates,context]);return choose(candidates);}});
  return {speech,instances,texts,seen};
}
test('best of three: the browser offers three hearings and a better one goes to word review with a notice',()=>{
  const f=chooser(()=>1);f.speech.start('en','ticket');const r=f.instances[0];assert.equal(r.maxAlternatives,3);
  r.onresult({resultIndex:0,results:[heard([['near paid 600 for dinner',.92],['Neha paid 600 for dinner'],['near paid 600 for dinner'],['ignored fourth']])]});
  assert.deepEqual(f.seen,[[['near paid 600 for dinner','Neha paid 600 for dinner'],'ticket']],'duplicates and a fourth hearing are dropped');
  assert.deepEqual(f.texts,[['Neha paid 600 for dinner',null,'ticket',{notice:'The browser’s other hearing matched your names better, so it was used. Check the words.'}]]);
});
test('best of three: the first hearing stays, unchanged, when the chooser keeps it, fails or answers out of range',()=>{
  for(const choose of [()=>0,()=>{throw Error('boom');},()=>7,()=>-1,()=>'1']){
    const f=chooser(choose);f.speech.start('en','ticket');
    f.instances[0].onresult({resultIndex:0,results:[heard([['Neha paid 600',.95],['near paid 600']])]});
    assert.deepEqual(f.texts,[['Neha paid 600',.95,'ticket']]);
  }
  const single=chooser(()=>1);single.speech.start();single.instances[0].onresult({resultIndex:0,results:[heard([['only one',.9]])]});
  assert.deepEqual(single.seen,[],'one hearing needs no choice');assert.deepEqual(single.texts,[['only one',.9,null]]);
});
test('best of three while holding: each piece keeps its hearings and pieces without one fall back to their first',()=>{
  const f=chooser(candidates=>candidates.findIndex(c=>c.includes('Neha')));f.speech.start('en','hold-ticket',{hold:true});const r=f.instances[0];r.onaudiostart();
  r.onresult({resultIndex:0,results:[heard([['Dinner 600',.9]]),heard([['near paid',.8],['Neha paid']])]});f.speech.finish();r.onend();
  assert.deepEqual(f.seen[0][0],['Dinner 600 near paid','Dinner 600 Neha paid']);
  assert.equal(f.texts[0][0],'Dinner 600 Neha paid');assert.equal(f.texts[0][1],null);assert.match(f.texts[0][3].notice,/other hearing/);
});
