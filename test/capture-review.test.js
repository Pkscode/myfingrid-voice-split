import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCaptureReview} from '../public/capture-review.js';
function fixture(){const shown=[],calls=[];return {shown,calls,control:createCaptureReview({show:value=>shown.push(value),cancel:()=>calls.push('cancel')})};}
test('page capture opens review once, when its words or error arrive',()=>{
 for(const result of [{text:'Create a group called Trip with Asha and Kabir',ticket:{generation:1}},{error:'No speech was recognized'}]){
  const f=fixture();f.control.begin();assert.equal(f.control.active,true);assert.deepEqual(f.shown,[]);
  assert.equal(f.control.receive(result),true);assert.deepEqual(f.shown,[result]);assert.equal(f.control.active,false);
  assert.equal(f.control.receive({text:'second'}),false);assert.equal(f.shown.length,1);
 }
});
test('cancelling discards the capture and cannot open a late popup',()=>{
 const f=fixture();f.control.begin();assert.equal(f.control.cancel(),true);assert.equal(f.control.active,false);
 assert.equal(f.control.receive({text:'late'}),false);assert.deepEqual(f.shown,[]);assert.deepEqual(f.calls,['cancel']);assert.equal(f.control.cancel(),false);
});

test('speech adapter and page review: the second tap stops, and the final words open review',async()=>{
 const {createSpeech}=await import('../public/speech.js');const shown=[],timers=new Map();let recognition,id=0;
 class Recognition{constructor(){recognition=this;}start(){}stop(){this.stopped=true;}abort(){}}
 const host={SpeechRecognition:Recognition,setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout(id){timers.delete(id);}};
 const review=createCaptureReview({show:value=>shown.push(value),cancel:()=>speech.stop()});
 const speech=createSpeech(host,{onText:(text,confidence,ticket)=>review.receive({text,confidence,ticket}),onError:error=>review.receive({error}),onState(){}});
 review.begin();speech.start('en','turn',{hold:true});recognition.onaudiostart();recognition.onresult({results:[Object.assign([{transcript:'Create a group Party with Asha and Kabir',confidence:.99}],{isFinal:false})]});assert.deepEqual(shown,[]);
 speech.finish();assert.equal(recognition.stopped,true);assert.deepEqual(shown,[]);recognition.onend();assert.equal(shown.length,1);assert.equal(shown[0].ticket,'turn');assert.equal(shown[0].confidence,null);assert.equal(timers.size,0);
});

test('a recording cutoff opens review at once, with its warning',async()=>{
 const {createSpeech}=await import('../public/speech.js');const shown=[],timers=new Map();let recognition,id=0;
 class Recognition{constructor(){recognition=this;}start(){}stop(){}abort(){}}
 const host={SpeechRecognition:Recognition,setTimeout(fn,ms){timers.set(++id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}};
 const review=createCaptureReview({show:value=>shown.push(value),cancel:()=>speech.stop()});
 const speech=createSpeech(host,{onText:(text,confidence,ticket,metadata)=>review.receive({text,confidence,ticket,captureNotice:metadata?.notice}),onError:error=>review.receive({error}),onState(){}});
 review.begin();speech.start('en','cutoff',{hold:true});recognition.onaudiostart();recognition.onresult({results:[Object.assign([{transcript:'dinner 900 and boating to be SP',confidence:.99}],{isFinal:false})]});[...timers.values()].find(t=>t.ms===90000).fn();
 assert.equal(shown.length,1);assert.match(shown[0].captureNotice,/90-second/);assert.equal(shown[0].confidence,null);assert.equal(timers.size,0);
});
