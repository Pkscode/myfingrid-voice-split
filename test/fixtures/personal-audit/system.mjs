// Deterministic invariant checks and simulated voice transport. No network.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
globalThis.fetch=async()=>{throw Error('No external requests')};
const mod=file=>import(pathToFileURL(resolve(process.argv[2],file+'.js')));
const {splitEqual,MAX_AMOUNT,today}=await mod('public/domain');
const {computeSplit}=await mod('public/split-engine');
const {handleTranscription}=await mod('lib/transcribe-endpoint');
const {createVoiceSpeech}=await mod('public/voice-speech');
const {expenseSubmission,reviewImpact}=await mod('public/shared-expense-review');
const {sharedExpenseRows}=await mod('public/shared-expense-voice');
let out=[];
async function test(name,fn){try{let info=await fn();out.push({name,pass:true,info:info||'OK'});}catch(e){out.push({name,pass:false,info:e.message});}}
const fixture=()=>({id:randomUUID(),name:'Goa',members:['Priyansh','Piyush','Shivam'].map(displayName=>({id:randomUUID(),profileId:randomUUID(),displayName,handle:displayName.toLowerCase()})),invites:[],version:1});
const g=fixture(),me=g.members[0].profileId;
const row=()=>sharedExpenseRows('I paid 900 for dinner split equally between everyone.',g,me)[0];
const review=rows=>({version:1,requestId:randomUUID(),rows});
const random={s:13012026,next(limit){this.s=(Math.imul(this.s,1664525)+1013904223)>>>0;return this.s%limit;}};
for(const method of ['equal','percent','shares','exact'])await test('Paise · '+method,()=>{
 for(let i=0;i<500;i++){
  const n=2+random.next(19),ids=Array.from({length:n},(_,j)=>'m'+j),payer=ids[random.next(n)];
  const amount=i%5===0?MAX_AMOUNT-random.next(100):n*2+random.next(50000000);
  const makeTotal=(sum)=>{let rem=sum;return ids.map((_,j)=>{let k=j===n-1?rem:1+random.next(rem-(n-1-j));rem-=k;return k;});};
  const weights=method==='percent'?makeTotal(10000):method==='exact'?makeTotal(amount):ids.map(()=>1+random.next(1000));
  const key={percent:'basisPoints',shares:'weight',exact:'amount'}[method];
  const entries=ids.map((memberId,j)=>({memberId,[key]:weights[j]}));
  const run=()=>method==='equal'?splitEqual(amount,ids,payer):computeSplit(amount,{method,entries},payer);
  const got=run();assert.deepEqual(got,run());assert.equal(got.length,n);assert.equal(got.reduce((s,p)=>s+p.amount,0),amount);
  const total=weights.reduce((a,b)=>a+b,0);
  for(const [j,p] of got.entries()){
    assert.equal(p.memberId,ids[j]);assert.ok(Number.isSafeInteger(p.amount)&&p.amount>=0);
    if(method==='equal')assert.equal(p.amount,Math.floor(amount/n)+(p.memberId===payer?amount%n:0));
    else if(method==='exact')assert.equal(p.amount,weights[j]);
    else{const scaled=BigInt(amount)*BigInt(weights[j]),den=BigInt(total);
      assert.ok([Number(scaled/den),Number((scaled+den-1n)/den)].includes(p.amount));}
  }
 }
 return '500 generated splits, 2–20 people, including near ₹1 crore';
});
await test('IST rollover',()=>{assert.equal(today(new Date('2026-12-12T18:29:59Z')),'2026-12-12');assert.equal(today(new Date('2026-12-12T18:30:00Z')),'2026-12-13');});
await test('One invalid expense blocks a batch',()=>{const r=review([row(),row()]);r.rows[1].amountText='900.001';assert.throws(()=>expenseSubmission(r,g));});
await test('Retry retains payload and rejects mutation',()=>{const r=review([row()]);r.payload=expenseSubmission(r,g);assert.deepEqual(expenseSubmission(r,g),r.payload);r.rows[0].amountText='910';assert.throws(()=>expenseSubmission(r,g));});
await test('Cross-group identity blocked',()=>assert.throws(()=>expenseSubmission(review([row()]),fixture())));
await test('Pending person blocked',()=>{const r=review([row()]);const other=structuredClone(g);other.invites.push(other.members.pop());assert.throws(()=>expenseSubmission(r,other));});
await test('Stale edit blocked',()=>{const r={...row(),editId:randomUUID(),baseVersion:1};assert.throws(()=>reviewImpact([r],g,[{...reviewImpact([row()],g,[]).items[0],id:r.editId,revision:2}]));});
await test('Replacement uses the delta',()=>{let id=randomUUID();let old={...reviewImpact([row()],g,[]).items[0],id,revision:1};let edit={...row(),amountText:'1200',editId:id,baseVersion:1};const res=reviewImpact([edit],g,[old]);assert.deepEqual(res.members.map(p=>p.impact),[20000,-10000,-10000]);assert.deepEqual(res.members.map(p=>p.net),[80000,-40000,-40000]);});
const wait=()=>new Promise(resolve=>setImmediate(resolve));
const lines=['I paid 75 for tea, split equally between everyone.','मैंने चाय के लिए ७५ रुपये दिए, सब में बराबर बाँटो।','Maine chai ke liye 75 diye, sab mein barabar baanto.'];
async function pipe(ext,words,mode='normal'){
 const type='audio/'+ext+(ext==='mp4'?'':';codecs=opus');
 const bytes=readFileSync(new URL('./fixtures/tone.'+ext,import.meta.url));
 let stopped=0,posts=0,calls=0,delivered=[],errors=[],metadataOK=false;
 class Recorder{
   static isTypeSupported(m){return m===type}
   start(){this.state='recording'}
   stop(){this.state='inactive';this.ondataavailable?.({data:new Blob([mode==='empty'?new Uint8Array(0):bytes])});this.onstop?.();}
 }
 const track={stop(){stopped++}};
 const host={MediaRecorder:Recorder,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track]})}},btoa,setTimeout,clearTimeout};
 const provider=async(url,opts)=>{
  if(url.includes('/rpc/'))return Response.json(true);
  calls++;
  const file=opts.body.get('file');
  metadataOK=file.type===type.split(';')[0]&&Buffer.from(await file.arrayBuffer()).equals(bytes)&&!opts.body.has('language');
  if(mode==='offline')throw new TypeError('Offline');
  if(mode==='busy')return new Response('',{status:429});
  if(mode==='late')await wait();
  return Response.json({text:words,segments:[{no_speech_prob:mode==='silence'?.98:.01}]});
 };
 const fetcher=async(url,options)=>{
  if(options.method!=='POST')return Response.json({enabled:true});
  posts++;
  if(mode==='expired')return new Response('',{status:401});
  return handleTranscription(new Request('https://test.invalid'+url,{...options,headers:{...options.headers,Origin:'https://test.invalid'}}),{env:{GROQ_API_KEY:'fictional',SUPABASE_URL:'https://jedpanaruusromvzvuzv.supabase.co',SUPABASE_PUBLISHABLE_KEY:'fictional'},fetcher:provider,logger(){}});
 };
 const client=createVoiceSpeech(host,{onText:(...args)=>delivered.push(args),onState(){},onError:e=>errors.push(e)},{fetcher,getToken:async()=>'mock.guest',consent:()=>mode!=='decline'});
 try{
  await client.start('en',{groupId:g.id},{hold:true});client.finish();client.finish();
  if(mode==='late')client.stop();
  for(let i=0;i<25;i++)await wait();
  if(mode==='normal'){
   assert.equal(errors.length,0,errors.join(' '));assert.equal(posts,1);assert.equal(calls,1);assert.ok(metadataOK);assert.equal(delivered.length,1);
   const [text,confidence,ticket]=delivered[0];assert.equal(text,words);assert.equal(confidence,null);assert.equal(ticket.groupId,g.id);
   const impact=reviewImpact(sharedExpenseRows(text,g,me),g,[]);
   assert.equal(impact.total,7500);assert.deepEqual(impact.members.map(m=>m.net),[5000,-2500,-2500]);
  }else{
   assert.equal(delivered.length,0);
   if(mode!=='late')assert.ok(errors.length>0);
   if(['decline','empty'].includes(mode))assert.equal(posts,0);
   if(['silence','busy','offline'].includes(mode))assert.equal(calls,1);
  }
  assert.equal(stopped,mode==='decline'?0:1);
 }finally{client.dispose();}
}
for(const ext of ['webm','ogg','mp4'])for(const [i,words] of lines.entries())await test('Simulated capture · '+ext+' · '+['English','Hindi','Hinglish'][i],()=>pipe(ext,words));
for(const mode of ['expired','late','silence','busy','offline','decline','empty'])await test('Recovery · '+mode,()=>pipe('webm',lines[0],mode));
console.log(JSON.stringify(out,null,2));
