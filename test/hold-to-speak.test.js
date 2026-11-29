import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindHoldToSpeak} from '../public/hold-to-speak.js';
function fixture(allowed=true,transfer=false){
  const document=new EventTarget(),window=new EventTarget();document.defaultView=window;document.hidden=false;
  const button=new EventTarget(),other=new EventTarget(),calls=[];
  for(const target of [button,other]){
    target.ownerDocument=document;target.disabled=false;target.attrs=new Map();target.capture=new Set();target.setAttribute=(key,value)=>target.attrs.set(key,value);target.removeAttribute=key=>target.attrs.delete(key);
    target.setPointerCapture=id=>target.capture.add(id);target.hasPointerCapture=id=>target.capture.has(id);target.releasePointerCapture=id=>{target.capture.delete(id);emit(document,'lostpointercapture',{pointerId:id});};
  }
  const control=bindHoldToSpeak(button,{begin(){calls.push('begin');return allowed;},finish(){calls.push('finish');},cancel(){calls.push('cancel');},captureTarget:()=>transfer?other:button});
  return {button,other,document,window,calls,control};
}
function emit(target,type,properties={}){const event=Object.assign(new Event(type,{cancelable:true}),properties);target.dispatchEvent(event);return event;}
const down=(f,id=1)=>emit(f.button,'pointerdown',{pointerId:id,button:0,isPrimary:true});
test('press begins once and releasing anywhere finishes once without a click restart',()=>{
  const f=fixture();down(f);down(f);assert.deepEqual(f.calls,['begin']);assert.equal(f.button.attrs.get('data-held'),'true');
  emit(f.document,'pointerup',{pointerId:2});assert.deepEqual(f.calls,['begin']);emit(f.document,'pointerup',{pointerId:1});emit(f.button,'click',{detail:1});emit(f.document,'pointerup',{pointerId:1});
  assert.deepEqual(f.calls,['begin','finish']);assert.equal(f.button.attrs.has('data-held'),false);
});
test('capture transfers to the composer button and cancellation never finishes a command',()=>{
  for(const reason of ['pointercancel','lostpointercapture','blur','visibility']){
    const f=fixture(true,true);down(f);assert.equal(f.other.capture.has(1),true);
    if(reason==='blur')emit(f.window,'blur');else if(reason==='visibility'){f.document.hidden=true;emit(f.document,'visibilitychange');}else emit(f.document,reason,{pointerId:1});
    emit(f.document,'pointerup',{pointerId:1});assert.deepEqual(f.calls,['begin','cancel']);assert.equal(f.other.attrs.has('data-held'),false);
  }
});
test('Space and Enter hold/release are accessible and key repeat does not restart recognition',()=>{
  for(const key of [' ','Enter']){const f=fixture();assert.equal(emit(f.button,'keydown',{key,repeat:false}).defaultPrevented,true);emit(f.button,'keydown',{key,repeat:true});emit(f.document,'keyup',{key});assert.deepEqual(f.calls,['begin','finish']);}
  const f=fixture();emit(f.button,'click',{detail:0});emit(f.button,'click',{detail:0});assert.deepEqual(f.calls,['begin','finish']);
});
test('permission explanation, disabled buttons, secondary touches and disposal cannot leave listening active',()=>{
  const f=fixture(false);down(f);emit(f.document,'pointerup',{pointerId:1});assert.deepEqual(f.calls,['begin']);
  const g=fixture();emit(g.button,'pointerdown',{pointerId:1,button:2,isPrimary:true});emit(g.button,'pointerdown',{pointerId:2,button:0,isPrimary:false});g.button.disabled=true;down(g);assert.deepEqual(g.calls,[]);
  g.button.disabled=false;down(g);g.control.dispose();emit(g.document,'pointerup',{pointerId:1});down(g);assert.deepEqual(g.calls,['begin','cancel']);
});
test('page and composer controls share one hold session across pointer and assistive activation',()=>{
  const f=fixture();f.control.dispose();f.calls.length=0;
  const control=bindHoldToSpeak([f.button,f.other],{begin:()=>{f.calls.push('begin');},finish:()=>f.calls.push('finish'),cancel:()=>f.calls.push('cancel'),captureTarget:()=>f.other});
  emit(f.button,'click',{detail:0});emit(f.other,'click',{detail:0});assert.deepEqual(f.calls,['begin','finish']);
  down(f);emit(f.document,'pointerup',{pointerId:1});assert.deepEqual(f.calls,['begin','finish','begin','finish']);control.dispose();
});
