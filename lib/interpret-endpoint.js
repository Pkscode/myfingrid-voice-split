import {randomUUID} from 'node:crypto';
import {interpretWithGroq,validateRequest} from './groq.js';
const localUsage=new Map();
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
async function readBody(request){
  if(Number(request.headers.get('content-length')||0)>16000)throw Object.assign(Error('Command is too large.'),{status:413});
  let size=0;const parts=[];for await(const part of request.body||[]){size+=part.length;if(size>16000)throw Object.assign(Error('Command is too large.'),{status:413});parts.push(part);}
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
// Also used by /api/receipt: one bill scan counts as one AI use against the same guest allowance.
export async function reserve(request,env,fetcher,onStage=()=>{}){
  const url=env.SUPABASE_URL,key=env.SUPABASE_PUBLISHABLE_KEY;
  if(url&&key){
    if(url!=='https://jedpanaruusromvzvuzv.supabase.co')throw Object.assign(Error('Guest authorization is not configured.'),{status:503});
    const authorization=request.headers.get('authorization');if(!/^Bearer [\w.-]+$/.test(authorization||''))throw Object.assign(Error('Guest session is still connecting. Retry or use manual entry.'),{status:401});
    const headers={apikey:key,Authorization:authorization};
    // One round trip (Phase 10): the database checks the guest token itself, and the quota function is granted only
    // to signed-in guests and refuses a missing auth.uid(), so a separate /auth/v1/user call added delay, not safety.
    onStage('guest_quota');
    const quota=await fetcher(url+'/rest/v1/rpc/reserve_voice_ai_usage',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(5000)});
    if(quota.status===401||quota.status===403)throw Object.assign(Error('Guest session expired. Reload or use manual entry.'),{status:401});
    if(!quota.ok)throw Object.assign(Error('AI usage allowance is unavailable or exhausted. Use the rule-based/manual entry.'),{status:429});
    if(await quota.json()!==true)throw Object.assign(Error('AI usage allowance reached. Use the rule-based/manual entry.'),{status:429});
    return;
  }
  if(env.VERCEL||!['localhost','127.0.0.1','[::1]'].includes(new URL(request.url).hostname))throw Object.assign(Error('AI guest authorization is not configured.'),{status:503});
  // shortcut: local-only process counters; public deployments require the durable guest quota above.
  const bucket=new Date().toISOString().slice(0,16),count=localUsage.get(bucket)||0;
  if(count>=6)throw Object.assign(Error('Local AI rate limit reached. Retry shortly or type manually.'),{status:429});
  localUsage.clear();localUsage.set(bucket,count+1);
}
export async function handleInterpretation(request,{env=process.env,fetcher=fetch,logger=record=>console.info(JSON.stringify(record))}={}){
  const enabled=Boolean(env.GROQ_API_KEY&&(!env.VERCEL||env.SUPABASE_URL&&env.SUPABASE_PUBLISHABLE_KEY));
  if(request.method==='GET')return json({enabled});
  if(request.method!=='POST')return new Response(null,{status:405,headers:{Allow:'GET, POST','Cache-Control':'no-store'}});
  const requestId=randomUUID(),started=Date.now();let stage='input',provider=null,modelUsed=null;
  // Per-stage timings for rehearsals (Phase 10), shown in the browser's network panel: durations only, no content.
  const timings=[];let lapStart=performance.now();
  const lap=name=>{const now=performance.now();timings.push(`${name};dur=${Math.round(now-lapStart)}`);lapStart=now;};
  function reply(value,status=200){
    const code=value.error?.match(/\((V(?:MONEY|[1-9][0-9]?)(?:-item[1-5])?(?:-(?:payer|participants))?)\)/)?.[1]||null;
    // Deliberately exclude request content, group/member/guest IDs, credentials and raw errors.
    try{logger({event:'voice_interpretation',requestId,status,stage:code?'validation':stage,code,...(provider?{provider}:{}),elapsedMs:Date.now()-started});}catch{/* Diagnostics must never break entry. */}
    const response=json(value,status);response.headers.set('X-Voice-Request-ID',requestId);
    response.headers.set('Server-Timing',[...timings,`total;dur=${Date.now()-started}`].join(', '));return response;
  }
  if(!enabled)return reply({error:'AI key not set. Rule-based and manual entry are available.'},503);
  if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('sec-fetch-site')==='cross-site')return reply({error:'Same-origin requests only.'},403);
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return reply({error:'Use a JSON command.'},415);
  try{
    const body=validateRequest(await readBody(request));lap('input');stage='guest_quota';await reserve(request,env,fetcher,value=>{stage=value;});lap('quota');
    stage='groq';
    const result=await interpretWithGroq(body,{apiKey:env.GROQ_API_KEY,fetcher,onModel:model=>{if(body.mode==='shared_personal')modelUsed=model;}});lap('groq');
    stage='complete';return reply({result,...(modelUsed?{model:modelUsed}:{})});
  }catch(error){provider=error.provider||null;if(['TimeoutError','AbortError'].includes(error.name))return reply({error:'AI took too long. Your words are kept; retry or use manual entry.'},504);return reply({error:error.status?error.message:'AI could not verify this command. Your words are kept; use rule-based or manual entry.'},error.status||422);}
}
