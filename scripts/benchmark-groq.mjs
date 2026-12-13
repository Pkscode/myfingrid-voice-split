// Explicitly run against an expiring protected evaluation deployment. No ledger writes; the provider key stays on Vercel.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';
import {scoreBenchmark as score} from './score-groq-benchmark.mjs';import {sharedAIContext} from '../public/shared-ai-fields.js';
const [deployment,guardFile,output='/tmp/voicesplit-model-benchmark.json']=process.argv.slice(2);
if(!deployment||!guardFile)throw Error('Usage: node scripts/benchmark-groq.mjs DEPLOYMENT GUARD_FILE [OUTPUT]');
const cases=JSON.parse(fs.readFileSync(new URL('../test/fixtures/groq-benchmark/cases.json',import.meta.url))),models=['openai/gpt-oss-20b','openai/gpt-oss-120b'];
if(cases.length!==60||new Set(cases.map(c=>c.id)).size!==60)throw Error('Frozen 60-case benchmark required.');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vs-model-eval-')),header=path.join(tmp,'headers'),payload=path.join(tmp,'payload');
fs.writeFileSync(header,'x-benchmark-token: '+fs.readFileSync(guardFile,'utf8').trim()+'\nContent-Type: application/json\n',{mode:0o600});
const summary={date:'2026-12-13',deployment,cases:60,settings:{temperature:0,reasoning_effort:'low',max_completion_tokens:3000,strict:true},models:{},results:[]};
if(fs.existsSync(output)){const prior=JSON.parse(fs.readFileSync(output));summary.results=prior.results||[];}

function save(){
 for(const model of models){const r=summary.results.filter(r=>r.model===model);const times=r.filter(r=>r.elapsedMs).map(r=>r.elapsedMs).sort((a,b)=>a-b);summary.models[model]={completed:r.length,accepted:r.filter(r=>r.accepted).length,accurate:r.filter(r=>r.score.pass).length,endToEnd:r.filter(r=>r.accepted&&r.score.pass).length,rateLimited:r.filter(r=>r.error==='rate_limit').length,p50Ms:times[Math.floor(times.length*.5)]||null,p95Ms:times[Math.floor(times.length*.95)]||null,languages:Object.fromEntries(['English','Hindi','Hinglish'].map(l=>{const x=r.filter(r=>r.language===l);return [l,{total:x.length,endToEnd:x.filter(r=>r.accepted&&r.score.pass).length}];}))};}
 fs.writeFileSync(output,JSON.stringify(summary,null,2)+'\n');
}
try{
 for(const [i,c] of cases.entries())for(const model of i%2?[...models].reverse():models){
  if(summary.results.some(r=>r.id===c.id&&r.model===model))continue;
  fs.writeFileSync(payload,JSON.stringify({model,context:sharedAIContext(c.text,c.group?[c.group]:[],c.group,c.actor)}),{mode:0o600});
  const call=spawnSync('vercel',['curl','/api/personal-benchmark','--deployment',deployment,'--','--silent','--show-error','--max-time','28','--request','POST','--header','@'+header,'--data-binary','@'+payload],{encoding:'utf8',maxBuffer:100000,timeout:40000});
  let response;try{response=JSON.parse(call.stdout);}catch{throw Error('Protected evaluation did not return JSON; no result was scored.');}
  if(response.error==='Not found')throw Error('Evaluation guard missing/expired or deployment not ready.');
  let result;try{result=score(response.result||response.candidate,c);}catch{result={pass:false,reason:'malformed_fields'};}
  summary.results.push({id:c.id,language:c.language,model,accepted:Boolean(response.result),score:result,error:response.error||null,elapsedMs:response.elapsedMs||null,usage:response.usage||null,result:response.result||response.candidate||null});save();
  console.log(JSON.stringify({id:c.id,model,accepted:Boolean(response.result),...result,error:response.error||null}));
  // The guarded endpoint short-circuits safety intents without a provider request.
  if(response.usage||response.error)await new Promise(resolve=>setTimeout(resolve,8000));
 }
 console.log(JSON.stringify(summary.models));
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
