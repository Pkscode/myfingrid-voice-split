import test from 'node:test';
import assert from 'node:assert/strict';
import {createVoiceTrace} from '../public/voice-trace.js';
const tick=async()=>{for(let i=0;i<12;i++)await new Promise(resolve=>setImmediate(resolve));};
function fixture({fetcher}={}){
  let owner='one',active=true;const calls=[],statuses=[];
  const trace=createVoiceTrace({getAccount:()=>({sessionToken:async()=> 'private-session-token'}),getOwner:()=>owner,enabled:()=>active,
    fetcher:async(url,options)=>{calls.push({url,...options});return fetcher?fetcher(options):Response.json({stored:true});},onStatus:s=>statuses.push(s)});
  return {trace,calls,statuses,owner:v=>owner=v,enabled:v=>active=v,events:()=>calls.flatMap(c=>JSON.parse(c.body))};
}
test('idle before delivery retains the attempt for transcript, review and confirmed action',async()=>{
  const f=fixture();f.trace.state('starting');const id=f.trace.id;f.trace.state('processing');f.trace.state('idle');
  f.trace.record('transcript_received',{transcript:'Maine 100 rupaye tea par diye'});
  f.trace.record('expense_review',{groupId:'fictional',rows:[{amount:10000}]});
  f.trace.record('action_succeeded',{operation:'saveExpenses'});await tick();
  assert.ok(f.events().length>=6);assert.ok(f.events().every(e=>e.attemptId===id));
  assert.equal(f.events().find(e=>e.stage==='transcript_received').transcript,'Maine 100 rupaye tea par diye');
  assert.deepEqual(f.events().map(e=>e.sequence),[1,2,3,4,5,6,7]);
  assert.match(f.statuses.at(-1),/diagnostics stored/);
  f.trace.state('starting');assert.notEqual(f.trace.id,id);await tick();
});
test('failed upload retries the same event ids, preserving order without saving a financial action',async()=>{
  let fail=true;const f=fixture({fetcher:()=>fail?new Response(null,{status:503}):Response.json({stored:true})});
  f.trace.begin();await tick();assert.match(f.statuses.at(-1),/pending/);
  fail=false;await f.trace.flush();assert.deepEqual(JSON.parse(f.calls[0].body),JSON.parse(f.calls[1].body));
  assert.ok(f.calls.every(c=>c.url==='/api/voice-events'));assert.ok(!f.calls.some(c=>c.body.includes('private-session-token')));
});
test('account reset drops unsent words and ignores an old upload completion',async()=>{
  let finish;const f=fixture({fetcher:()=>new Promise(resolve=>finish=resolve)});
  f.trace.begin();await tick();f.trace.record('transcript_received',{transcript:'First private words'});
  f.trace.reset();f.owner('two');f.trace.state('starting');finish(Response.json({stored:true}));await tick();
  assert.equal(f.calls.length,2);assert.ok(!f.calls[1].body.includes('First private words'));
  f.enabled(false);f.trace.record('transcript_received',{transcript:'Business words'});assert.equal(f.trace.id,null);
  finish(Response.json({stored:true}));await tick();
});
test('diagnostics are absent for signed-out users and stop on account switch',async()=>{
  const f=fixture();f.enabled(false);f.trace.state('starting');f.trace.record('capture_error',{message:'Permission'});await tick();assert.equal(f.calls.length,0);
  f.enabled(true);f.trace.begin();await tick();f.owner('two');f.trace.record('transcript_received',{transcript:'Must not upload'});await tick();assert.ok(!f.events().some(e=>e.transcript));
});

test('oversized metadata cannot poison the upload queue or discard the raw returned words',async()=>{
 const f=fixture();f.trace.begin();f.trace.record('expense_review',{transcript:'Maine 100 diye',rows:[{description:'x'.repeat(13000)}]});await tick();
 const row=f.events().find(e=>e.stage==='expense_review');assert.equal(row.transcript,'Maine 100 diye');assert.equal(row.details.kind,'details_omitted');assert.match(f.statuses.at(-1),/stored/);
});
