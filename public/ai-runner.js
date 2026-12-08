import {interpretationContext} from './ai-fields.js';
function validationReason(error){
  const code=error.validationCode||'',number=/^V(\d+)/.exec(code)?.[1],item=/-item([1-5])/.exec(code)?.[1];
  const subject=item?`Expense ${item}: `:'';
  const reasons={1:'AI returned an unreadable draft. Please retry.',2:'AI returned more than five expenses. Use a shorter command.',6:'AI returned an inconsistent expense list. Please retry.',3:'AI could not verify the member names.',4:'AI could not verify the group name.',5:'AI could not verify who is adding.',7:'AI did not return enough expense detail.',8:'AI could not match its result to the recorded words.',9:'AI missed a requested expense.',10:'AI left out an amount or expense.',11:'AI did not separate all requested expenses.',12:'AI missed the expense.',13:'AI returned incomplete expense fields.',14:'AI could not verify the description.',15:'AI could not resolve who “I” means.',16:'AI could not verify the participants.',17:code.endsWith('-payer')?'AI could not match the payer to the recorded words.':'AI could not match a participant to the recorded words.',18:'AI could not verify the amount.',19:'This split method needs an equal-split review.'};
  if(code.startsWith('K'))return 'AI could not match the entry to your words.';
  if(reasons[number])return subject+reasons[number];
  if(code.startsWith('VMONEY'))return subject+'AI could not verify one unambiguous amount.';
  if(error.message==='Payer disagrees with the explicit words.')return 'The proposed payer conflicts with the recorded words.';
  return 'AI could not verify the names, amount or split.';
}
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
      const response=await Promise.race([client.interpret({...(flow.interpretationContext?.(text)??interpretationContext(flow,text)),transcript:text},controller.signal),aborted]);
      if(!fresh())return;
      if(response.disabled||response.result?.kind==='unknown'){onNotice(response.disabled?'Rule-based entry. AI is not configured.':'Using rule-based interpretation for this command.');fallback();return;}
      const action=flow.receiveInterpretation(response.result,text,ticket,uncertain);
      onNotice('AI-assisted draft. Check names, amount and shares before saving.');onAction(action);
    }catch(error){
      if(!fresh())return;
      const reason=error.status===429?'AI request limit reached.':error.status===401?'Guest connection expired. Reload to reconnect.':error.status===503?'AI is not configured.':error.status===502?'AI service is unavailable.':error.status===504||error.code==='AI_TIMEOUT'||error.name==='AbortError'?'AI took too long.':error.name==='TypeError'?'Could not connect to AI.':error.status===422||!error.status?validationReason(error):'AI request failed.';
      onNotice(reason+' Using rule-based entry; your words are kept.');fallback();
    }finally{clearTimeout(timer);if(task===job){task=null;onBusy(false);}}
  }};
}
