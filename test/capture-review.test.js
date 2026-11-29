import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCaptureReview} from '../public/capture-review.js';
function fixture(){const shown=[],calls=[];return {shown,calls,control:createCaptureReview({show:value=>shown.push(value),waiting:()=>calls.push('waiting'),cancel:()=>calls.push('cancel')})};}
test('page capture does not open review until release and final words both arrive',()=>{
 const f=fixture();f.control.begin();assert.equal(f.control.active,true);assert.deepEqual(f.shown,[]);f.control.finish();assert.deepEqual(f.shown,[]);const result={text:'Create a group called Trip with Asha and Kabir',ticket:{generation:1}};assert.equal(f.control.receive(result),true);assert.deepEqual(f.shown,[result]);assert.equal(f.control.active,false);f.control.finish();assert.equal(f.shown.length,1);
});
test('early service completion and errors wait for release without moving the held button',()=>{
 for(const result of [{text:'words',ticket:{generation:1}},{error:'No speech was recognized'}]){const f=fixture();f.control.begin();f.control.receive(result);assert.deepEqual(f.shown,[]);assert.deepEqual(f.calls,['waiting']);f.control.finish();assert.deepEqual(f.shown,[result]);assert.equal(f.control.active,false);}
});
test('cancelling before or after release discards buffered results and cannot open a late popup',()=>{
 for(const released of [false,true]){const f=fixture();f.control.begin();if(released)f.control.finish();else f.control.receive({text:'buffered'});assert.equal(f.control.cancel(),true);assert.equal(f.control.active,false);f.control.finish();assert.equal(f.control.receive({text:'late'}),false);assert.deepEqual(f.shown,[]);assert.deepEqual(f.calls.filter(c=>c==='cancel'),['cancel']);assert.equal(f.control.cancel(),false);}
});

test('speech adapter and page review wait through interim results, release and final completion',async()=>{
 const {createSpeech}=await import('../public/speech.js');const shown=[],timers=new Map();let recognition,id=0;
 class Recognition{constructor(){recognition=this;}start(){}stop(){this.stopped=true;}abort(){}}
 const host={SpeechRecognition:Recognition,setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout(id){timers.delete(id);}};
 const review=createCaptureReview({show:value=>shown.push(value),waiting(){},cancel:()=>speech.stop()});
 const speech=createSpeech(host,{onText:(text,confidence,ticket)=>review.receive({text,confidence,ticket}),onError:error=>review.receive({error}),onState(){}});
 review.begin();speech.start('en','turn',{hold:true});recognition.onaudiostart();recognition.onresult({results:[Object.assign([{transcript:'Create a group Party with Asha and Kabir',confidence:.99}],{isFinal:false})]});assert.deepEqual(shown,[]);
 review.finish();speech.finish();assert.equal(recognition.stopped,true);assert.deepEqual(shown,[]);recognition.onend();assert.equal(shown.length,1);assert.equal(shown[0].ticket,'turn');assert.equal(shown[0].confidence,null);assert.equal(timers.size,0);
});

test('a recording cutoff carries its warning into review only after the held gesture is released',async()=>{
 const {createSpeech}=await import('../public/speech.js');const shown=[],waiting=[],timers=new Map();let recognition,id=0;
 class Recognition{constructor(){recognition=this;}start(){}stop(){}abort(){}}
 const host={SpeechRecognition:Recognition,setTimeout(fn,ms){timers.set(++id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}};
 const review=createCaptureReview({show:value=>shown.push(value),waiting:value=>waiting.push(value),cancel:()=>speech.stop()});
 const speech=createSpeech(host,{onText:(text,confidence,ticket,metadata)=>review.receive({text,confidence,ticket,captureNotice:metadata?.notice}),onError:error=>review.receive({error}),onState(){}});
 review.begin();speech.start('en','cutoff',{hold:true});recognition.onaudiostart();recognition.onresult({results:[Object.assign([{transcript:'dinner 900 and boating to be SP',confidence:.99}],{isFinal:false})]});[...timers.values()].find(t=>t.ms===90000).fn();assert.equal(shown.length,0);assert.match(waiting[0].captureNotice,/90-second/);review.finish();assert.equal(shown.length,1);assert.match(shown[0].captureNotice,/90-second/);assert.equal(shown[0].confidence,null);assert.equal(timers.size,0);
});
