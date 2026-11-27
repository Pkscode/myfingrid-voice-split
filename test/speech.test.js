import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpeech } from '../public/speech.js';
function fixture(supported=true){
  const instances=[],texts=[],states=[],errors=[],timers=new Map(),spoken=[];
  class Recognition{constructor(){instances.push(this);}start(){}stop(){this.stopped=true;}abort(){this.aborted=true;}}
  const host={...(supported?{SpeechRecognition:Recognition}:{}),setTimeout(fn,ms){assert.equal(ms,30000);timers.set(1,fn);return 1;},clearTimeout(id){timers.delete(id);},speechSynthesis:{cancel(){spoken.length=0;},getVoices:()=>[{lang:'en-IN'},{lang:'hi-IN'}],speak:u=>spoken.push(u)},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}}};
  const speech=createSpeech(host,{onText:(...args)=>texts.push(args),onState:s=>states.push(s),onError:e=>errors.push(e)});
  return {host,speech,instances,texts,states,errors,timers,spoken};
}
const result=(text,confidence=.99)=>({resultIndex:0,results:[Object.assign([{transcript:text,confidence}],{isFinal:true})]});
test('each listening turn uses selected locale, delivers once and stops before text',()=>{
  for(const [lang,locale] of [['en','en-IN'],['hi','hi-IN'],['hinglish','hi-IN']]){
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
  for(const error of ['not-allowed','service-not-allowed','audio-capture','network','no-speech','other']){
    const f=fixture();f.speech.start();f.instances[0].onerror({error});assert.equal(f.errors.length,1);assert.equal(f.texts.length,0);assert.equal(f.timers.size,0);
  }
  const f=fixture();f.speech.start();const late=f.instances[0].onresult;f.timers.get(1)();late(result('hello'));assert.match(f.errors[0],/30 seconds/);assert.equal(f.texts.length,0);
  const u=fixture(false);u.speech.start();assert.equal(u.speech.supported,false);assert.match(u.errors[0],/unavailable/);
});
test('stop listening collects final words; readback stops recognition, uses matching voice and cleans up',()=>{
  const f=fixture();f.speech.start();const r=f.instances[0];f.speech.finish();assert.ok(r.stopped);r.onresult(result('final'));assert.equal(f.texts.length,1);
  f.speech.start();const late=f.instances[1].onresult;f.speech.speak('नमस्ते',true,'hi');late(result('confirm expense'));assert.equal(f.texts.length,1);assert.equal(f.spoken[0].lang,'hi-IN');f.speech.dispose();assert.equal(f.spoken.length,0);
  f.host.speechSynthesis.getVoices=()=>[];f.speech.speak('text',true,'hi');assert.match(f.errors.at(-1),/No matching/);
});
test('a recognition end without words reports a useful fallback instead of silently going idle',()=>{
  const f=fixture();f.speech.start();f.instances[0].onend();assert.equal(f.texts.length,0);assert.match(f.errors[0],/No speech was recognized/);assert.equal(f.states.at(-1),'idle');
});
