import {randomUUID} from 'node:crypto';
import {verifySession} from './clerk-auth.js';
import {serviceDatabase} from './supabase-server.js';
import {crossOrigin,diagnostics,defaultLogger,failure,readText} from './http.js';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const forbidden=/(?:token|authorization|api_?key|secret|password|ciphertext)|^(?:audio(?:data|bytes)?|recording|upi(?:_?id)?|vpa|bankAccount|ifsc)$/iu;
function privateFields(value){return value&&typeof value==='object'&&Object.entries(value).some(([key,item])=>forbidden.test(key)||privateFields(item));}
export function voiceEvents(value,source='client') {
  if(!Array.isArray(value)||!value.length||value.length>12)throw failure('Send up to twelve diagnostic events.',400);
  return value.map(event=>{
    if(!event||Object.keys(event).some(key=>!['attemptId','eventId','sequence','stage','transcript','details'].includes(key))||
      !uuid.test(event.attemptId)||!uuid.test(event.eventId)||!Number.isInteger(event.sequence)||event.sequence<0||event.sequence>1000||
      typeof event.stage!=='string'||!/^[a-z_]{1,40}$/u.test(event.stage)||
      event.transcript!==undefined&&(typeof event.transcript!=='string'||event.transcript.length>800))throw failure('Invalid diagnostic event.',400);
    const details=event.details??{};
    if(!details||typeof details!=='object'||Array.isArray(details)||Buffer.byteLength(JSON.stringify(details))>12000||privateFields(details)||
      Object.keys(details).some(key=>!['kind','groupId','requestId','model','mime','bytes','status','message','action','rows','operation','source'].includes(key)))
      throw failure('Invalid diagnostic details.',400);
    return {...event,details,source};
  });
}
export async function handleVoiceEvents(request,{env=process.env,fetcher=fetch,logger=defaultLogger,now=Date.now(),keys,database}={}){
  const {reply}=diagnostics('personal_voice_diagnostics',logger);
  if(!['GET','POST'].includes(request.method))return new Response(null,{status:405,headers:{Allow:'GET, POST'}});
  if(crossOrigin(request))return reply({error:'Same-origin requests only.'},403);
  try{
    const session=await verifySession(request,{env,fetcher,now,...(keys?{keys}:{})});
    const db=database===undefined?serviceDatabase(env,fetcher):database;
    if(!db)throw failure('Diagnostics are not configured.',503);
    if(request.method==='GET')return reply({events:await db.voiceEvents(session.userId,null)});
    if(!/^application\/json(?:;|$)/iu.test(request.headers.get('content-type')||''))throw failure('Send diagnostic events as JSON.',415);
    let body;try{body=JSON.parse(await readText(request,48000));}catch(error){throw error.status?error:failure('Invalid diagnostic request.',400);}
    await db.voiceEvents(session.userId,voiceEvents(body));
    return reply({stored:true});
  }catch(error){return reply({error:error.status?error.message:'Diagnostics could not be stored.'},error.status||503);}
}
// A supplied trace token is independently verified. A diagnostics failure never alters transcription.
export async function serverVoiceEvent(request,stage,{transcript,details={}}={},options={}){
  const attemptId=request.headers.get('x-voice-attempt-id'),token=request.headers.get('x-voice-trace-token');
  if(!uuid.test(attemptId||'')||!token)return;
  let timer;
  try{
    const fetcher=options.fetcher??fetch;
    options={...options,fetcher:(url,init={})=>fetcher(url,{...init,signal:AbortSignal.any([...(init.signal?[init.signal]:[]),AbortSignal.timeout(1000)])})};
    await Promise.race([(async()=>{
    const headers=new Headers(request.headers);headers.set('authorization','Bearer '+token);
    const session=await verifySession(new Request(request.url,{headers}),options);
    const db=options.database??serviceDatabase(options.env??process.env,options.fetcher??fetch);
    if(!db)return;
    await db.voiceEvents(session.userId,[{attemptId,eventId:randomUUID(),sequence:0,source:'server',stage,details,
      ...(transcript!==undefined?{transcript}:{})}]);
    })(),new Promise(resolve=>{timer=setTimeout(resolve,1200);})]);
  }catch{/* Diagnostics must not break voice capture. */}finally{clearTimeout(timer);}
}
