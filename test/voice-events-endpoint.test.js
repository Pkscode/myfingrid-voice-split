import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {handleVoiceEvents,serverVoiceEvent,voiceEvents} from '../lib/voice-events-endpoint.js';
import {handleTranscription} from '../lib/transcribe-endpoint.js';
import {routeFor} from '../lib/router.js';
const pair=generateKeyPairSync('rsa',{modulusLength:2048}),NOW=Date.UTC(2026,11,13),HOST='fictional.clerk.accounts.dev',ORIGIN='https://voicesplit.example';
const env={CLERK_PUBLISHABLE_KEY:`pk_test_${Buffer.from(HOST+'$').toString('base64')}`,CLERK_SECRET_KEY:'fictional-test-only'};
const jwt=(claims={})=>{const parts=[{alg:'RS256',kid:'fixture'},{sub:'user_FictionalVoice',iss:'https://'+HOST,azp:ORIGIN,exp:NOW/1000+60,...claims}].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url'));return parts.join('.')+'.'+sign('RSA-SHA256',Buffer.from(parts.join('.')),pair.privateKey).toString('base64url');};
const id='11111111-1111-4111-8111-111111111111';
const event={attemptId:id,eventId:id,sequence:1,stage:'transcript_received',transcript:'Sahoo paid 100 for tea',details:{groupId:id,rows:[{paidById:id,participants:[id]}]}};
const request=(events=null,headers={})=>new Request(ORIGIN+'/api/voice-events',{method:events?'POST':'GET',headers:{Authorization:'Bearer '+jwt(),Origin:ORIGIN,...(events?{'Content-Type':'application/json'}:{}),...headers},...(events?{body:JSON.stringify(events)}:{})});
const options=database=>({env,now:NOW,keys:async()=>pair.publicKey,database,logger:()=>{}});
test('Clerk actor owns diagnostic writes and reads, while public logs contain no words',async()=>{
 const calls=[],logs=[];const opts={...options({voiceEvents:async(...args)=>{calls.push(args);return [];}}),logger:v=>logs.push(v)};
 const response=await handleVoiceEvents(request([event]),opts);assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(calls[0][0],'user_FictionalVoice');assert.equal(calls[0][1][0].source,'client');
 assert.equal((await handleVoiceEvents(request(),opts)).status,200);assert.deepEqual(calls[1],['user_FictionalVoice',null]);
 assert.ok(!JSON.stringify(logs).includes('Sahoo'));assert.ok(!JSON.stringify(logs).includes('user_Fictional'));assert.equal(routeFor('/api/voice-events'),handleVoiceEvents);
});
test('cross-site, invalid identity, forged actor and sensitive detail fields are refused before persistence',async()=>{
 let writes=0;const opts=options({voiceEvents:async()=>writes++});
 assert.equal((await handleVoiceEvents(request([event],{Origin:'https://elsewhere.example'}),opts)).status,403);
 assert.equal((await handleVoiceEvents(request([event],{Authorization:'Bearer bad'}),opts)).status,401);
 for(const e of [{...event,actor:'somebody'}, {...event,source:'server'}, {...event,transcript:'x'.repeat(801)}, {...event,details:{action:{token:'secret'}}}, {...event,details:{rows:[{upiId:'private@upi'}]}}, {...event,details:{audio:'recording'}}]){
  assert.equal((await handleVoiceEvents(request([e]),opts)).status,400);
 }
 assert.equal(writes,0);assert.throws(()=>voiceEvents(Array(13).fill(event)));
});
test('database failures do not leak database messages',async()=>{
 const response=await handleVoiceEvents(request([event]),options({voiceEvents:async()=>{throw Error('private SQL');}}));
 assert.equal(response.status,503);assert.ok(!(await response.text()).includes('private SQL'));
});
test('server transcript is independently Clerk verified and never includes audio or credentials',async()=>{
 const calls=[];const opts=options({voiceEvents:async(...args)=>calls.push(args)});
 const req=new Request(ORIGIN+'/api/transcribe',{headers:{Authorization:'Bearer guest-token','X-Voice-Attempt-ID':id,'X-Voice-Trace-Token':jwt()}});
 await serverVoiceEvent(req,'transcription_complete',{transcript:event.transcript,details:{model:'whisper-large-v3',status:200}},opts);
 assert.equal(calls[0][0],'user_FictionalVoice');assert.equal(calls[0][1][0].source,'server');assert.equal(calls[0][1][0].transcript,event.transcript);
 assert.ok(!JSON.stringify(calls).includes('guest-token'));assert.ok(!JSON.stringify(calls).includes(jwt()));
 await serverVoiceEvent(new Request(req.url,{headers:{'X-Voice-Attempt-ID':id,'X-Voice-Trace-Token':'bad'}}),'transcription_complete',{},opts);assert.equal(calls.length,1);
 await serverVoiceEvent(req,'transcription_complete',{},options({voiceEvents:async()=>{throw Error('offline');}}));
});

test('the actual transcription handler stores verified server words and survives diagnostic database failure',async()=>{
 const audio=Buffer.concat([Buffer.from([0x1a,0x45,0xdf,0xa3]),Buffer.alloc(20)]).toString('base64');
 const config={...env,GROQ_API_KEY:'fictional-provider',VERCEL:'1',SUPABASE_URL:'https://jedpanaruusromvzvuzv.supabase.co',SUPABASE_PUBLISHABLE_KEY:'fictional-public',SUPABASE_SERVICE_ROLE_KEY:'fictional-service'};
 for(const mode of ['success','diagnostics_offline','provider_limit']){
  const writes=[],logs=[];
  const req=new Request(ORIGIN+'/api/transcribe',{method:'POST',headers:{Origin:ORIGIN,'Content-Type':'application/json',Authorization:'Bearer fictional.guest','X-Voice-Attempt-ID':id,'X-Voice-Trace-Token':jwt({exp:Date.now()/1000+60})},body:JSON.stringify({audio,type:'audio/webm'})});
  const response=await handleTranscription(req,{env:config,logger:v=>logs.push(v),fetcher:async(url,opts)=>{
    if(url.includes('jwks'))return Response.json({keys:[{...pair.publicKey.export({format:'jwk'}),kid:'fixture'}]});
    if(url.includes('reserve_voice_ai_usage'))return Response.json(true);
    if(url.includes('personal_voice_events')){writes.push(JSON.parse(opts.body));return mode==='diagnostics_offline'?new Response(null,{status:503}):Response.json({stored:true});}
    assert.equal(url,'https://api.groq.com/openai/v1/audio/transcriptions');return mode==='provider_limit'?new Response(null,{status:429}):Response.json({text:'Maine tea ke 100 diye'});
  }});
  assert.equal(response.status,mode==='provider_limit'?429:200);
  assert.equal(writes.length,1);assert.equal(writes[0].clerk_user,'user_FictionalVoice');
  const row=writes[0].events[0];assert.equal(row.source,'server');assert.equal(row.stage,mode==='provider_limit'?'transcription_failed':'transcription_complete');
  if(mode==='provider_limit')assert.equal(row.details.status,429);else assert.equal(row.transcript,'Maine tea ke 100 diye');
  assert.ok(!JSON.stringify(writes).includes(audio));assert.ok(!JSON.stringify(writes).includes('fictional-service'));assert.ok(!JSON.stringify(logs).includes('Maine tea'));
 }
});
