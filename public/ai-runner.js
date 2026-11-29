import {interpretationContext} from './ai-fields.js';
export function createAIRunner({client,currentFlow,onBusy,onAction,onNotice}){
  let task=null;
  function cancel(){if(!task)return;const prior=task;task=null;prior.controller.abort();onBusy(false);}
  return {get busy(){return task!==null;},cancel,async run(flow,text,ticket,{uncertain=false,fallback}={}){
    if(!flow.canInterpret(text)){fallback();return;}
    if(task?.flow===flow&&task.text===text&&task.generation===ticket.generation)return;
    cancel();const controller=new AbortController(),job={controller,flow,text,generation:ticket.generation};task=job;onBusy(true);
    const timer=setTimeout(()=>controller.abort(),18000);
    const fresh=()=>task===job&&currentFlow()===flow&&flow.generation===ticket.generation&&!flow.wordsChanged;
    try{
      const aborted=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(Object.assign(Error('AI request cancelled or timed out.'),{code:'AI_TIMEOUT'})),{once:true}));
      const response=await Promise.race([client.interpret({...interpretationContext(flow,text),transcript:text},controller.signal),aborted]);
      if(!fresh())return;
      if(response.disabled||response.result?.kind==='unknown'){onNotice(response.disabled?'Rule-based entry. AI is not configured.':'Using rule-based interpretation for this command.');fallback();return;}
      const action=flow.receiveInterpretation(response.result,text,ticket,uncertain);
      onNotice('AI-assisted draft. Check names, amount and shares before saving.');onAction(action);
    }catch(error){
      if(!fresh())return;
      const reason=error.status===429?'AI request limit reached.':error.status===401?'Guest connection expired. Reload to reconnect.':error.status===503?'AI is not configured.':error.status===502?'AI service is unavailable.':error.status===504||error.code==='AI_TIMEOUT'||error.name==='AbortError'?'AI took too long.':error.name==='TypeError'?'Could not connect to AI.':error.status===422||!error.status?'AI could not verify the names, amount or split.':'AI request failed.';
      onNotice(reason+' Using rule-based entry; your words are kept.');fallback();
    }finally{clearTimeout(timer);if(task===job){task=null;onBusy(false);}}
  }};
}
