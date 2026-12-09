import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindTapToSpeak,DOUBLE_TAP_MS} from '../public/tap-to-speak.js';
// `live` stands in for the microphone: begin() starts it, finish() stops it, and a test may end it by itself.
function fixture({allowed=true}={}){
  const calls=[],clock={t:1000},buttons=[new EventTarget(),new EventTarget()],mic={live:false};
  for(const b of buttons)b.disabled=false;
  const control=bindTapToSpeak(buttons,{begin(source){calls.push(['begin',buttons.indexOf(source)]);if(allowed)mic.live=true;return allowed;},finish(){calls.push(['finish']);mic.live=false;},recording:()=>mic.live,now:()=>clock.t});
  const tap=(i=0,wait=1000)=>{clock.t+=wait;const event=new Event('click',{cancelable:true});buttons[i].dispatchEvent(event);return event;};
  return {calls,clock,buttons,mic,control,tap};
}
test('first tap starts, second tap stops, and the next tap starts again',()=>{
  const f=fixture();assert.equal(f.tap().defaultPrevented,true);assert.equal(f.mic.live,true);
  f.tap();assert.equal(f.mic.live,false);f.tap();
  assert.deepEqual(f.calls,[['begin',0],['finish'],['begin',0]]);
});
test('a double-click does not stop a recording as it starts',()=>{
  const f=fixture();f.tap();f.tap(0,DOUBLE_TAP_MS-1);assert.deepEqual(f.calls,[['begin',0]]);assert.equal(f.mic.live,true);
  f.tap(0,DOUBLE_TAP_MS);assert.deepEqual(f.calls,[['begin',0],['finish']]);
});
test('a recording that ended by itself needs no extra tap',()=>{
  const f=fixture();f.tap();f.mic.live=false;f.tap();assert.deepEqual(f.calls,[['begin',0],['begin',0]]);
});
test('any bound button stops the one recording (page button, then composer button)',()=>{
  const f=fixture();f.tap(0);f.tap(1);assert.deepEqual(f.calls,[['begin',0],['finish']]);
});
test('a refused start, a disabled button and disposal leave nothing recording',()=>{
  const f=fixture({allowed:false});f.tap();f.tap(0,DOUBLE_TAP_MS);assert.deepEqual(f.calls,[['begin',0],['begin',0]],'a refused start does not count as a tap');assert.equal(f.mic.live,false);
  const g=fixture();g.buttons[0].disabled=true;g.tap();assert.deepEqual(g.calls,[]);
  g.buttons[0].disabled=false;g.control.dispose();g.tap();assert.deepEqual(g.calls,[]);
});
