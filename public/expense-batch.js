import {canonicalJson,commitGroup,commitDraft,validateDraft,validateState} from './domain.js';
export const batchItemId=(requestId,index)=>`${requestId}-item-${index}`;
export function validateBatchDraft(draft,groups){
  if(draft.needsDate)throw Error('Choose an explicit date for this expense.');
  if(!['equal','exact','percent','shares'].includes(draft.method)||(draft.method==='equal')!==(draft.split==null))throw Error('Choose how to split this expense.');
  return validateDraft(draft,groups);
}
// Pure staging only: the controller persists the complete returned snapshot once.
export function commitExpenseBatch(state,{requestId,operation,groupSnapshot,drafts}){
  if(typeof requestId!=='string'||!requestId||!Array.isArray(drafts)||drafts.length<2||drafts.length>5||!groupSnapshot)throw Error('This review expired. Start again.');
  if(operation&&(operation.kind!=='group'||operation.requestId!==requestId||groupSnapshot.id!=='group-'+requestId))throw Error('Invalid group review.');
  const marker=requestId+'-batch';
  if(operation&&state.applied.includes(requestId)&&!state.applied.includes(marker))throw Error('This group request already exists without this batch. Reopen the review.');
  const staged=operation?commitGroup(state,operation):state,group=staged.groups.find(g=>g.id===groupSnapshot.id);
  if(canonicalJson(group)!==canonicalJson(groupSnapshot))throw Error('This group changed. Reopen the review.');
  drafts.forEach((draft,index)=>{
    if(draft.groupId!==group.id||draft.requestId!==batchItemId(requestId,index)||draft.editId)throw Error('Invalid expense review.');
    validateBatchDraft(draft,staged.groups);
  });
  const applied=drafts.filter(d=>state.applied.includes(d.requestId));
  if(state.applied.includes(marker)){
    if(applied.length!==drafts.length)throw Error('Incomplete saved batch. Reload for recovery.');
    for(const draft of drafts){const saved=state.expenses.find(e=>e.id===draft.requestId);if(!saved||['groupId','amount','paidById','date'].some(k=>saved[k]!==draft[k])||saved.description!==draft.description.trim()||canonicalJson(saved.participants)!==canonicalJson(draft.participants)||saved.createdById!==(draft.actorId||undefined)||canonicalJson(saved.split??null)!==canonicalJson(draft.split??null))throw Error('This review was already saved with different details.');}
    return state;
  }
  if(applied.length||state.applied.includes(requestId)&&!operation||state.expenses.some(e=>e.id===marker))throw Error('Some of this request already exists. Reopen the review.');
  let next=staged;for(const draft of drafts)next=commitDraft(next,draft);
  return validateState({...next,applied:[...next.applied,marker]});
}
