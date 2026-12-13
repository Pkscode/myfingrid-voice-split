import {expenseGroup} from '../public/shared-participants.js';
import {openUpi,upiKey} from './upi-crypto.js';
import {expenseShares} from '../public/shared-expense-rules.js';
import { crossOrigin, defaultLogger, diagnostics, failure, readText } from './http.js';
import { verifySession } from './clerk-auth.js';
import { serviceDatabase } from './supabase-server.js';
import { sharedRequest } from '../public/shared-group-rules.js';
const errors={
  'PVP01':[409,'A different payment report is waiting. Confirm or decline that report before recording another amount.'],
  'PVS01':[409,'This group has financial history and cannot be deleted. Hide it from your list instead.'],
  '42501':[403,'You do not have access to this group or invitation.'],
  'P0002':[404,'That account, group or invitation is no longer available.'],
  '40001':[409,'This group or username changed. Refresh and review before continuing.'],
  '23505':[409,'This request was already used for different details. Start a new review.'],
  '54000':[429,'The group or request limit was reached. Try again later.'],
  '22023':[400,'These group details are invalid. Review and try again.'],
  'PGRST202':[503,'Shared groups need a server update. Your local groups are unchanged.'],
};
export async function handlePersonalGroups(request,{env=process.env,fetcher=fetch,logger=defaultLogger,now=Date.now(),keys,database}={}){
  const {state,reply}=diagnostics('personal_groups',logger);
  if(!['GET','POST'].includes(request.method))return new Response(null,{status:405,headers:{Allow:'GET, POST','Cache-Control':'no-store'}});
  if(crossOrigin(request))return reply({error:'Same-origin requests only.'},403);
  try{
    state.stage='auth';const session=await verifySession(request,{env,fetcher,now,...(keys?{keys}:{})});
    const db=database===undefined?serviceDatabase(env,fetcher):database;
    if(!db)throw failure('Shared groups are not configured.',503);
    state.stage='input';let action;
    if(request.method==='GET'){
      if(new URL(request.url).search)throw failure('Send username lookups through the review form.',400);
      action={action:'list'};
    }else{
      if(!/^application\/json(?:;|$)/iu.test(request.headers.get('content-type')||''))throw failure('Send the request as JSON.',415);
      const text=await readText(request,128000);
      let body;
      try{body=JSON.parse(text);}catch{throw failure('The request could not be read. Reopen the review and try again.',400);}
      try{action=sharedRequest(body);}catch{throw failure('Check the details in your review and try again.',400);}
    }
    state.stage=action.action;
    if(action.action==='saveExpenses'){
      const ledger=action.items.some(item=>item.receipt)?await db.personalGroups(session.userId,{action:'ledger',groupId:action.groupId}):null;
      const members=ledger?.group?.members&&expenseGroup(ledger.group).members.map(p=>p.id);
      if(ledger&&!members)throw failure('The invoice group could not be verified. Reopen the review.',503);
      try{action={...action,items:action.items.map(item=>({...item,shares:expenseShares(item,action.groupId,members)}))};}
      catch{throw failure('The invoice lines, total, members and shares must match. Reopen the review.',400);}
    }
    const result=await db.personalGroups(session.userId,action);
    if(action.action==='recipientQr'){
      const person=result?.recipient;
      try{return reply({recipient:person?{handle:person.handle,upiId:openUpi(person,person.id,upiKey(env))}:null});}
      catch{return reply({recipient:null});}
    }
    return reply(result);
  }catch(error){
    if(error.code==='PGRST202'&&state.stage==='lookup')return reply({error:'Username lookup is unavailable. Keep this review open and try Find again.'},503);
    const known=errors[error.code];
    if(known)return reply({error:known[1]},known[0]);
    if(error.status===502)return reply({error:'Shared groups are unavailable. Your review is kept; try again.'},502);
    if(error.status)return reply({error:error.message},error.status);
    return reply({error:'Shared groups could not be loaded. Try again.'},500);
  }
}
