import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {COACH_KEY,COACH_STEPS,coachDone,placeCard} from '../public/coach-marks.js';

const view={width:400,height:800},card={width:300,height:200};
test('the card sits below the control, above it near the bottom, pinned when neither fits, centred with no control',()=>{
  assert.deepEqual(placeCard({top:100,left:50,width:100,height:40},card,view),{top:152,left:12},'below, and kept 12px inside the left edge');
  assert.deepEqual(placeCard({top:700,left:300,width:80,height:60},card,view),{top:488,left:88},'above');
  assert.deepEqual(placeCard({top:150,left:0,width:400,height:600},card,view),{top:588,left:50},'a tall control: pinned to the bottom');
  assert.deepEqual(placeCard(null,card,view),{top:300,left:50},'centred');
  assert.deepEqual(placeCard(null,{width:390,height:900},view),{top:12,left:12},'too big: starts at the top-left gap');
});
test('the tour is remembered once finished; unreadable storage shows it',()=>{
  const memory=new Map(),storage={getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,value)};
  assert.equal(coachDone(storage),false);storage.setItem(COACH_KEY,'done');assert.equal(coachDone(storage),true);
  assert.equal(coachDone({getItem(){throw new Error('blocked');}}),false);assert.equal(coachDone(undefined),false);
});
test('every step points at a control that exists on the page, and the tour can be replayed from About',()=>{
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  for(const {target} of COACH_STEPS.filter(step=>step.target)){
    const [, kind, name]=target.match(/^([#.])([\w-]+)/u);
    assert.match(html,new RegExp(kind==='#'?`id="${name}"`:`class="[^"]*\\b${name}\\b`,'u'),target);
  }
  assert.match(html,/id="replayTour"/u);
  assert.ok(COACH_STEPS.length<=5,'a short tour');
  assert.doesNotMatch(JSON.stringify(COACH_STEPS),/business|khata/iu,'the Personal pitch does not advertise the paused mode');
});
