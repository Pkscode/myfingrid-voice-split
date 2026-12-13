import {sharedRequest} from './shared-group-rules.js';
import {abortable} from './abortable.js';
export function createSharedGroupsClient({getAccount,getProfile,fetcher=fetch,trace=()=>{}}){
  let generation=0;const controllers=new Set();
  async function call(command){
    const body=sharedRequest(command),owner=getProfile()?.id,account=getAccount(),ticket=generation,identity=account?.identity;
    if(!account?.signedIn||!owner||!getProfile()?.handle)throw Error('Finish your account profile to use shared groups.');
    const current=()=>{if(account.identity!==identity||ticket!==generation||getProfile()?.id!==owner||!account.signedIn)throw Error('Your account changed. Reopen the review.');};
    const controller=new AbortController();controllers.add(controller);const timeout=setTimeout(()=>controller.abort(),20000);
    try{
      const token=await abortable(()=>account.sessionToken(),controller.signal);current();if(!token)throw Error('Sign in again to open shared groups.');
      if(body.action!=='list'&&body.action!=='ledger'&&body.action!=='recipientQr')trace('action_requested',{operation:body.action,action:body});
      const response=await fetcher('/api/personal-groups',{method:body.action==='list'?'GET':'POST',cache:'no-store',signal:controller.signal,
        headers:{Authorization:`Bearer ${token}`,...(body.action!=='list'?{'Content-Type':'application/json'}:{})},...(body.action!=='list'?{body:JSON.stringify(body)}:{})});
      let value;try{value=await response.json();}catch{throw Error('Shared groups returned an unexpected response. Try again.');}current();
      if(!response.ok)throw Object.assign(Error(response.status===401?'Your sign-in expired. Sign in again and reopen your review.':value.error||'Shared groups could not be reached. Try again.'),{status:response.status});
      if(body.action!=='list'&&body.action!=='ledger'&&body.action!=='recipientQr')trace('action_succeeded',{operation:body.action,requestId:body.requestId||'',groupId:body.groupId||value.groupId||''});
      return value;
    }catch(error){trace('action_failed',{operation:body.action,status:error.status||0,message:error.message});current();if(controller.signal.aborted)throw Error('Shared groups took too long. Your review is kept; try again.');if(error instanceof TypeError)throw Error('Could not reach shared groups. Reconnect and retry this review.');throw error;}finally{clearTimeout(timeout);controllers.delete(controller);}
  }
  return {call,cancel(){generation++;for(const controller of controllers)controller.abort();controllers.clear();}};
}
