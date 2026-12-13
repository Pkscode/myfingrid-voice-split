// Personal diagnostics use Clerk authorization independently of the speech service's guest session.
export function createVoiceTrace({getAccount,getOwner,enabled,fetcher=fetch,onStatus=()=>{},uuid=()=>crypto.randomUUID()}){
  let attempt=null,queue=[],pending=null,epoch=0;
  async function tokenFor(account){
    let timer;
    try{return await Promise.race([account?.sessionToken(),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1000);})]);}
    finally{clearTimeout(timer);}
  }
  const current=()=>attempt&&enabled()&&attempt.owner===getOwner();
  function record(stage,data={}){
    if(!current()||attempt.sequence>=100)return;
    const {transcript,...metadata}=data;
    const details=new TextEncoder().encode(JSON.stringify(metadata)).length<=12000?metadata:{kind:'details_omitted',operation:metadata.operation||'',requestId:metadata.action?.requestId||'',message:'Review details exceeded the diagnostic size limit.'};
    queue.push({owner:attempt.owner,event:{attemptId:attempt.id,eventId:uuid(),sequence:++attempt.sequence,stage,
      ...(transcript!==undefined?{transcript:String(transcript).slice(0,800)}:{}),details}});
    if(queue.length>80){queue.shift();onStatus('Some diagnostics could not be uploaded. Keep this page open and reconnect.');}
    void flush();
  }
  function begin(){
    if(!enabled()||!getOwner()){attempt=null;return;}
    attempt={id:uuid(),owner:getOwner(),sequence:0,recording:true};
    onStatus('Voice reference '+attempt.id.slice(0,8)+' · diagnostics pending');
    record('attempt_started');
  }
  async function flush(){
    if(pending||!queue.length)return;
    const owner=getOwner(),ticket=epoch;
    queue=queue.filter(item=>item.owner===owner);
    if(!queue.length)return;
    const batch=queue.slice(0,3),account=getAccount();
    pending=(async()=>{
      try{
        const token=await tokenFor(account);
        if(ticket!==epoch||owner!==getOwner())return false;
        if(!token)throw Error('Diagnostic session unavailable');
        const response=await fetcher('/api/voice-events',{method:'POST',cache:'no-store',keepalive:true,
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
          body:JSON.stringify(batch.map(item=>item.event)),signal:AbortSignal.timeout(5000)});
        if(!response.ok||(await response.json()).stored!==true)throw Error('Diagnostics unavailable');
        if(ticket!==epoch||owner!==getOwner())return false;
        const sent=new Set(batch);queue=queue.filter(item=>!sent.has(item));
        onStatus('Voice reference '+(attempt?.id.slice(0,8)||'')+' · '+(queue.length?'syncing diagnostics':'diagnostics stored'));
        return true;
      }catch{
        if(ticket===epoch)onStatus('Voice reference '+(attempt?.id.slice(0,8)||'')+' · diagnostics pending; keep this page open.');
        return false;
      }
    })();
    const success=await pending;pending=null;
    if((success||ticket!==epoch)&&queue.length)void flush();
  }
  return {
    get id(){return current()?attempt.id:null;},
    begin,record,flush,
    state(state){
      if(state==='starting'&&!attempt?.recording)begin();
      if(!current())return;
      if(state==='idle')attempt.recording=false;
      record('capture_state',{kind:state});
    },
    async headers(){
      if(!current())return {};
      const capture=attempt;
      try{
        const token=await tokenFor(getAccount());
        return capture===attempt&&current()&&token?{'X-Voice-Attempt-ID':capture.id,'X-Voice-Trace-Token':token}:{};
      }catch{return {};}
    },
    reset(){epoch++;attempt=null;queue=[];onStatus('');}
  };
}
