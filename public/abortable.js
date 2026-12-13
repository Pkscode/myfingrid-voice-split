// Bound work which may ignore AbortSignal (session-token providers and controlled adapters).
export function abortable(work,signal){
 if(!signal)return Promise.resolve().then(work);
 return new Promise((resolve,reject)=>{
  const finish=(fn,value)=>{signal.removeEventListener('abort',stop);fn(value);};
  const stop=()=>finish(reject,new DOMException('Operation cancelled.','AbortError'));
  if(signal.aborted){stop();return;}
  signal.addEventListener('abort',stop,{once:true});
  Promise.resolve().then(()=>{if(signal.aborted)throw new DOMException('Operation cancelled.','AbortError');return work();}).then(value=>finish(resolve,value),error=>finish(reject,error));
 });
}
