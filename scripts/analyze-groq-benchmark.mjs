// Offline replay against the current guards. This never calls a provider or saves a ledger.
import {readFileSync} from 'node:fs';
import {sharedAIContext} from '../public/shared-ai-fields.js';
import {validateSharedInterpretation,isNewSharedFinancialCommand} from '../public/shared-ai-validation.js';
import {scoreBenchmark} from './score-groq-benchmark.mjs';
const cases=JSON.parse(readFileSync(new URL('../test/fixtures/groq-benchmark/cases.json',import.meta.url)));
export function analyzeBenchmark(run){
 const records=run.results.map(r=>{
  const c=cases.find(c=>c.id===r.id);if(!c)throw Error('Unknown benchmark ID');
  let accepted=false,score={pass:false,reason:r.error||'missing_result'};
  try{
   let raw=r.result;
   if(!isNewSharedFinancialCommand(c.text))raw={kind:'unknown',groupName:null,memberNames:[],speakerText:null,expenses:[]};
   // Successful single proposals were returned in the existing canonical single-item shape.
   // They already passed source validation; use the unchanged original command for the stricter replay.
   else if(raw?.expense&&!raw.expenses?.length){const {expense,expenses,...rest}=raw;raw={...rest,expenses:[{sourceText:c.text,...expense}]};}
   const value=validateSharedInterpretation(raw,c.text,sharedAIContext(c.text,c.group?[c.group]:[],c.group,c.actor));accepted=true;score=scoreBenchmark(value,c);
  }catch{/* Missing or rejected evidence is a failure to reach an accurate proposal, even if safe. */}
  return {...r,finalReplay:{accepted,...score}};
 });
 const models={};
 for(const model of [...new Set(records.map(r=>r.model))]){
  const rows=records.filter(r=>r.model===model),pass=r=>r.finalReplay.accepted&&r.finalReplay.pass;
  models[model]={total:rows.length,providerAttempts:rows.filter(r=>r.usage||r.error).length,providerResponsesWithUsage:rows.filter(r=>r.usage).length,guardedWithoutProvider:rows.filter(r=>!r.usage&&!r.error).length,observedValidatedAccurate:rows.filter(r=>r.accepted&&r.score.pass).length,finalGuardReplayAccurate:rows.filter(pass).length,
   finalGuardReplayFailures:rows.filter(r=>!pass(r)).map(r=>({id:r.id,reason:r.finalReplay.reason})),
   languages:Object.fromEntries(['English','Hindi','Hinglish'].map(language=>{const group=rows.filter(r=>r.language===language);return [language,{total:group.length,observedValidatedAccurate:group.filter(r=>r.accepted&&r.score.pass).length,finalGuardReplayAccurate:group.filter(pass).length}];}))};
 }
 return {models};
}
if(process.argv[1]&&import.meta.url===new URL('file:'+process.argv[1]).href){for(const file of process.argv.slice(2)){const run=JSON.parse(readFileSync(file));console.log(JSON.stringify({file,...analyzeBenchmark(run)},null,2));}}
