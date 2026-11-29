import { amountIn, parseMoney, withoutCurrencyAmounts } from './numbers.js';
import { today, validateDraft, money, balances } from './domain.js';
import { clean, digits, memberName, matchMember, participantNames, mentionedGroups, prompt, previewText, isConfirm, isCancel, isAccept, isBalanceQuery, isSelfReference } from './language.js';
export { matchMember, isConfirm, isCancel, previewText };
export const namedGroup=(text,groups)=>{const found=mentionedGroups(text,groups);return found.length===1?found[0]:null;};
const equal = text => /\b(?:equal(?:ly)?|evenly|barabar|samaan)\b|बराबर|समान/iu.test(text);
const everyone = text => /^(?:everyone|everybody|all of us|all members|sab|sabhi|sab log|सभी|सब|सब लोग)$/iu.test(clean(text));
function namesIn(text,group,actorId) {
  if(/\b(?:everyone|everybody|all members|all of us|sabhi|sab log)\b|सभी|सब लोग/iu.test(text))return ['everyone'];
  let withOnly=false;
  let value=text.match(/\b(?:between|among)\s+(.+?)(?=[।!?;]|\.(?!\d)|\s+(?:equally|evenly|paid by|in the|in group|in flatmates|in goa|in studio)|$)/iu)?.[1];
  if(!value){
    const before=text.match(/(.+?)\s+(?:ke\s+|के\s+)?(?:beech|बीच|mein|में)\s+(?:barabar|बराबर|equally|evenly|samaan|समान)/iu)?.[1];
    if(before)value=before.split(/[।.!?;]/u).at(-1).replace(/^.*?(?:^|\s)(?:diye|diya|kiye|kiya|paid|spent|covered|दिए|दिये|दिया|किए|किया)(?=[\s,]|$)[\s,]*(?:(?:aur|and|और)\s+)?/iu,'');
  }
  if(!value){value=text.match(/\bwith\s+(.+?)(?=[।!?;]|\.(?!\d)|\s+(?:equally|evenly|paid by|in the|in group|in flatmates|in goa|in studio)|$)/iu)?.[1];withOnly=Boolean(value);}
  if(!value)return null;
  let names=value.replace(/^.*?\bbetween\s+/i,'').replace(/^[,:\s]+|[,:\s]+$/gu,'').split(/\s*(?:,|&|\band\b|\baur\b|और)\s*/iu).map(s=>s.trim()).filter(Boolean);
  names=participantNames(names,group,actorId);
  const includesSpeaker=names.some(name=>{const matches=group?matchMember(name,group,actorId):[];return isSelfReference(name) || (matches.length===1 && matches[0].id===actorId);});
  if(withOnly && !includesSpeaker){
    if(!/\b(?:split|share|divide)\b[^।!?;]*\bwith\s/iu.test(text))return null;
    names.push('me');
  }
  return names;
}
function cleanDescription(text){
  return withoutCurrencyAmounts(text)
    .replace(/^.*?\s+(?:ne|ने)\s+/iu,'')
    .replace(/^(?:maine|mene|मैंने|मैने)\s+/iu,'')
    .replace(/^(?:the|a|an)\s+/iu,'')
    .replace(/\s+(?:kaa? bill|का बिल|bill)$/iu,'')
    .replace(/^[,:\s]+|[,:\s]+$/gu,'').trim();
}
function descriptionIn(text) {
  const end='(?=[।!?;]|\\.(?!\\d)|\\s+(?:and\\s+it|that)\\s+is\\s+(?:to|going to)\\b|\\s+(?:split|divide|share|spread|between|among|with|paid by|equally|evenly|in flatmates|in goa|in studio)|$)';
  const after=text.match(new RegExp('(?:\\bfor\\s+|description(?: to| is)?\\s+)(.+?)'+end,'iu'))?.[1];
  if(after)return cleanDescription(after);
  const named=text.match(new RegExp('\\bin the name of\\s+(.+?)'+end,'iu'))?.[1];
  if(named)return cleanDescription(named.replace(/\s+and\s*$/iu,''));
  const on=text.match(new RegExp('\\bon\\s+(?!today\\b|20\\d\\d-)(.+?)'+end,'iu'))?.[1];
  if(on && !/^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|christmas|diwali|eid|holi|my birthday|the \d|\d)/iu.test(on))return cleanDescription(on);
  const bill=text.match(/(?:^|[।.!?;])\s*(.+?)\s+(?:bill\s+(?:was|is)|costs?|kaa? bill|का बिल)\s+/iu)?.[1];
  if(bill)return cleanDescription(bill);
  const before=text.match(/(.+?)\s+(?:ke liye|के लिए|pe|par|पर|पे)(?:\s|$)/iu)?.[1];
  return before?cleanDescription(before.split(/[।.!?;]/u).at(-1)):null;
}
function parseFields(text,draft,group) {
  const next={...draft};
  if(/\b(?:not\s+(?:split\s+)?equally|do not split|don[’']t split|barabar\s+(?:mat|nahi)|percent(?:age)?|unequal(?:ly)?|alag alag)\b|\d\s*%|बराबर\s+(?:मत|नहीं)|प्रतिशत|असमान|अलग अलग|split.*\b(?:half|third|quarter)\b/iu.test(text))throw Object.assign(new Error('Only equal splits are supported.'),{field:'method'});
  if(/\b(?:except|excluding|exclude|without|not including|not everyone|everyone but|chhodkar|chhod ke)\b|छोड़कर|छोड़कर|के अलावा/iu.test(text))throw Object.assign(new Error('Choose the exact participants in the manual form.'),{field:'participants'});
  const dates=[...digits(text).matchAll(/\b20\d\d-\d\d-\d\d\b/g)];
  if(dates.length===1){next.date=dates[0][0];next.needsDate=false;}
  else if(dates.length>1)next.needsDate=true;
  else if(/\b(?:yesterday|tomorrow|last week|kal|parso|parson|pichle|agle|somvaar|somwar|mangalwar|budhwar|guruwar|shukrawar|shanivar|ravivar|last night|last month|next week|dated|date is|on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|christmas|diwali|eid|holi|my birthday|the \d|\d))\b|कल|परसों|पिछले|अगले|तारीख|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार/iu.test(text))next.needsDate=true;
  const amount=amountIn(text);
  if(amount!==null)next.amount=amount;
  const description=descriptionIn(text);if(description)next.description=description;
  else if(!next.description&&amount!==null&&/\btransaction\s+(?:done|paid)\s+by\b/iu.test(text))next.description='Shared expense';
  const payer=text.match(/\b(?:paid by|payer(?: to| is)?)\s+(.+?)(?=[।,.!?;]|\s+(?:split|between|for|on)|$)/iu)?.[1]
    || text.match(/\btransaction\s+(?:done|paid)\s+by\s+(.+?)\s+(?:was|is|of|worth)\s+/iu)?.[1]
    || text.match(/\btransaction\s+(?:(?:worth|of)\s+)?\d[\d,.]*\s+(?:done|paid)\s+by\s+(.+?)(?=\s+(?:that\s+is|split|for|on)\b|[।,.!?;]|$)/iu)?.[1]
    || text.match(/\btransaction\s+by\s+(.+?)(?=\s+(?:rupees?\b|rupaye\b|₹|rs\.?\s|inr\s|रुपये))/iu)?.[1]
    || text.match(/\btransaction?\s+to\s+be\s+added\s+(?:into|to)\s+(?:it|this group|the group)\s+is\s+by\s+(.+?)\s+(?:that\s+is\s+(?:of\s+)?|of\s+|worth\s+)/iu)?.[1]
    || text.match(/(?:^|[।.!?;,:])\s*(?:please\s+)?(?:add (?:an? )?expense\s*[:,-]?\s*)?([^।.!?;,:]+?)\s+(?:paid|spent|covered|ne|ने)\s+/iu)?.[1]
    || (/(?:^|[।.!?;,:]|\bke liye\s+|के लिए\s+)(?:maine|mene|मैंने|मैने)\s/iu.test(text)?'me':null);
  if(payer){next._payer=payer.trim();next.paidById=null;}
  const names=namesIn(text,group,draft.actorId);if(names){next._names=names;next.participants=null;}
  if(equal(text))next.method='equal';
  return next;
}
function question(draft,field,language,choices=[],detail='') {return {draft,field,ready:false,choices,prompt:prompt(field,language),detail};}
const choicesFor = members => members.map(m=>({label:memberName(m),value:m.id}));
export function advance(draft,groups,language='en') {
  const group=groups.find(g=>g.id===draft.groupId);
  if(!group)return question(draft,'group',language,groups.map(g=>({label:g.name,value:g.id})));
  if(!draft.actorId&&(isSelfReference(draft._payer||'')||draft._names?.some(isSelfReference)))return question(draft,'identity',language,choicesFor(group.members));
  if(!draft.amount)return question(draft,'amount',language);
  if(!draft.description?.trim())return question(draft,'description',language);
  if(!draft.paidById){
    const candidates=draft._payer?matchMember(draft._payer,group,draft.actorId):[];
    if(candidates.length===1)draft={...draft,paidById:candidates[0].id};
    else return question(draft,'payer',language,choicesFor(candidates.length?candidates:group.members),draft._payer || '');
  }
  if(!draft.participants){
    if(!draft._names?.length)return question(draft,'participants',language,[{label:'Everyone in this group',value:'everyone'}]);
    if(draft._names.length===1&&everyone(draft._names[0]))draft={...draft,participants:group.members.map(m=>m.id)};
    else{
      const participants=[];
      for(let i=0;i<draft._names.length;i++){
        const candidates=matchMember(draft._names[i],group,draft.actorId);
        if(candidates.length!==1)return {...question(draft,'member',language,choicesFor(candidates.length?candidates:group.members),draft._names[i]),nameIndex:i};
        if(participants.includes(candidates[0].id))return question({...draft,_names:null},'participants',language,[],'A participant was repeated.');
        participants.push(candidates[0].id);
      }
      draft={...draft,participants};
    }
  }
  if(!draft.method)return question(draft,'method',language,[{label:'Split equally',value:'equally'}]);
  if(draft.needsDate)return question(draft,'date',language);
  try{validateDraft(draft,groups);}catch(error){return question(draft,'repair',language,[],error.message);}
  return {draft,field:null,ready:true,choices:[],prompt:prompt('preview',language),detail:''};
}
export function begin(text,groupId,groups,requestId,expense=null,actorId=null,language='en') {
  const draft=expense?{...expense,participants:[...expense.participants],editId:expense.id,baseVersion:expense.version,requestId,actorId:actorId||undefined,method:'equal'}:{groupId,requestId,actorId:actorId||undefined,amount:null,description:'',paidById:null,participants:null,date:today(),method:null};
  if(expense&&mentionedGroups(text,groups).some(g=>g.id!==expense.groupId))return question(draft,'repair',language,[],prompt('finish',language));
  try{return advance(parseFields(text,draft,groups.find(g=>g.id===draft.groupId)),groups,language);}catch(error){return question(draft,error.field || 'amount',language,[],error.message);}
}
export function answer(session,text,groups,language='en') {
  let draft={...session.draft};const group=groups.find(g=>g.id===draft.groupId);
  try{
    // Read every supplied field before asking the next question; a reply may be a complete expense.
    draft=parseFields(text,draft,group);
    switch(session.field){
      case 'amount':if(draft.amount===session.draft.amount)draft.amount=amountIn(text) ?? parseMoney(text);break;
      case 'description':if(!descriptionIn(text))draft.description=text.trim();break;
      case 'payer':case 'member':{
        if(session.field==='payer'&&draft._payer!==session.draft._payer)break;
        if(session.field==='member'&&draft._names!==session.draft._names)break;
        const matches=matchMember(text,group,draft.actorId);
        if(matches.length!==1)return {...session,choices:choicesFor(matches.length?matches:group.members),detail:text};
        if(session.field==='payer')draft.paidById=matches[0].id;
        else{draft._names=[...draft._names];draft._names[session.nameIndex]=memberName(matches[0]);}
        break;
      }
      case 'participants':draft._names=namesIn(text,group,draft.actorId) || text.split(/\s*(?:,|&|\band\b|\baur\b|और)\s*/iu);draft.participants=null;break;
      case 'method':if(!equal(text)&&!/^(?:yes|haan|han|हाँ|हां)$/u.test(clean(text)))return question(draft,'method',language,[],prompt('unsupported',language));draft.method='equal';break;
      case 'date':draft.date=digits(text).trim();draft.needsDate=false;break;
      default:if(JSON.stringify(draft)===JSON.stringify(session.draft))return {...session,prompt:prompt(session.ready?'preview':'repair',language),detail:prompt('repair',language)};
    }
    return advance(draft,groups,language);
  }catch(error){return {...session,prompt:prompt(session.field || 'repair',language),detail:error.message};}
}
export function balanceText(state,groupId,actorId,language='en') {
  const group=state.groups.find(g=>g.id===groupId),rows=balances(state,groupId);
  if(!rows.some(m=>m.id===actorId))throw new Error('Select your identity in this group first.');
  const mine=rows.find(m=>m.id===actorId);
  const label=language==='hi'?(mine.net<0?'आपको देना है':'आपको मिलना है'):language==='hinglish'?(mine.net<0?'Aapko dena hai':'Aapko milna hai'):(mine.net<0?'You owe':'You are owed');
  return `${group.name}. ${memberName(mine)}: ${label} ${money(Math.abs(mine.net))}. `+rows.filter(m=>m.id!==actorId).map(m=>`${memberName(m)}: ${language==='hi'?(m.net<0?'देना':'मिलना'):language==='hinglish'?(m.net<0?'dena':'milna'):(m.net<0?'owes':'is owed')} ${money(Math.abs(m.net))}`).join('. ');
}

// Owns conversational state only; persistence remains in the existing ledger controller.
export class VoiceFlow {
  constructor({groups,groupId,actors=new Map(),requestId,expense=null,language='en'}) {
    Object.assign(this,{groups,groupId,actors,requestId,expense,language});
    this.phase='entry';this.session=null;this.pending=null;this.queued=null;this.generation=0;this.revision=0;
    this.actorId=actors.get(groupId) || null;
    if(!this.actorId)this.phase='identity';
    this.message=prompt(this.phase,language);this.detail='';
  }
  get group(){return this.groups.find(g=>g.id===this.groupId);}
  get draft(){return this.session?.draft;}
  get choices(){return this.phase==='identity'?choicesFor(this.group.members):this.phase==='group'?this.groups.map(g=>({label:g.name,value:g.id})):this.session?.choices || [];}
  get dirty(){return Boolean(this.session || this.queued || this.expense);}
  ticket(){return {generation:++this.generation,phase:this.phase,revision:this.revision};}
  invalidate(){this.generation++;}
  receiveSpeech(text,confidence,ticket){
    if(!ticket || ticket.generation!==this.generation || ['saved','cancelled','saving'].includes(this.phase))return {};
    this.invalidate();
    if(this.pending&&isAccept(text))return this.acceptTranscript();
    if(confidence===null || !Number.isFinite(confidence) || confidence<.65){this.pending={text,ticket};this.message=prompt('review',this.language);return {};}
    return this.submit(text,ticket);
  }
  acceptTranscript(edited){if(edited!==undefined&&this.pending)this.pending.text=edited;const pending=this.pending;if(!pending)return {};this.pending=null;return this.submit(pending.text,pending.ticket);}
  setLanguage(language){this.invalidate();this.pending=null;this.language=language;this.message=prompt(this.phase==='clarification'?this.session.field:this.phase,this.language);}
  choose(value){
    if(this.phase==='identity')return this.selectIdentity(value,true);
    const choice=this.choices.find(c=>c.value===value);if(!choice)return {};
    const text=['payer','member'].includes(this.session?.field)?choice.label:value;
    return this.submit(text);
  }
  selectIdentity(text,byId=false){
    const matches=byId?this.group.members.filter(m=>m.id===text):matchMember(text,this.group);
    if(matches.length!==1){this.message=prompt('identity',this.language);this.detail=text;return {};}
    this.actorId=matches[0].id;this.actors.set(this.groupId,this.actorId);this.phase='entry';this.message=prompt('entry',this.language);this.detail='';
    if(this.session?.field==='identity'){
      this.session=advance({...this.session.draft,actorId:this.actorId},this.groups,this.language);this.revision++;
      this.phase=this.session.ready?'preview':'clarification';this.message=this.session.prompt;this.detail=this.session.detail;
      return this.session.ready?{preview:true}:{};
    }
    if(this.queued){const text=this.queued;this.queued=null;return this.submit(text,undefined,Boolean(this.groupResolved));}
    return {identity:true};
  }
  editPreview(){
    if(this.phase!=='preview' || this.pending)return null;
    const value=structuredClone(this.draft);this.invalidate();
    this.phase='entry';this.session=null;this.queued=null;this.message=prompt('entry',this.language);this.detail='';
    return value;
  }
  manual(draft){
    if(draft.groupId!==this.groupId)throw new Error('Choose this draft’s group.');
    const value={...draft,actorId:this.actorId||undefined,method:'equal'};validateDraft(value,this.groups);
    this.session={draft:value,field:null,choices:[],ready:true};this.phase='preview';this.revision++;this.pending=null;this.detail='';this.message=prompt('preview',this.language);return {preview:true};
  }
  submit(text,ticket={phase:this.phase,revision:this.revision},skipGroup=false){
    if(typeof text!=='string' || !text.trim() || text.length>800)return {};
    if(['saved','cancelled','saving'].includes(this.phase))return {};
    if(isCancel(text)){this.phase='cancelled';this.pending=null;this.invalidate();this.message=prompt('cancelled',this.language);return {cancel:true};}
    if(isConfirm(text)){
      if(this.phase==='preview'&&ticket.phase==='preview'&&ticket.revision===this.revision&&!this.pending){this.phase='saving';return {save:true,draft:structuredClone(this.draft)};}
      this.message=prompt('early',this.language);return {};
    }
    if(this.pending){if(isAccept(text))return this.acceptTranscript();this.message=prompt('review',this.language);return {};}
    if(/^(?:new expense|start again|naya kharcha|नया खर्च)/iu.test(text)&&this.dirty){this.message=prompt('finish',this.language);return {};}
    const mentioned=skipGroup?[]:mentionedGroups(text,this.groups);
    if(!skipGroup && (mentioned.length>1 || (!mentioned.length && /\bin (?:group )?[a-z][a-z ]*$/iu.test(text)))){
      if(this.dirty&&this.phase!=='group'){this.message=prompt('finish',this.language);return {};}
      this.groupQuestion=true;this.queued=text;this.message=prompt('group',this.language);this.phase='group';return {};
    }
    if(this.phase==='group'){
      const found=this.groups.find(g=>g.id===text || clean(g.name)===clean(text));
      if(!found){this.message=prompt('group',this.language);return {};}
      this.groupResolved=true;this.groupId=found.id;this.actorId=this.actors.get(found.id)||null;this.phase=this.actorId?'entry':'identity';
      const queued=this.queued;this.queued=null;
      if(!this.actorId){this.queued=queued;this.message=prompt('identity',this.language);return {};}
      return this.submit(queued || '',undefined,true);
    }
    if(mentioned.length===1 && mentioned[0].id!==this.groupId){
      if(this.expense||this.dirty){this.message=prompt('finish',this.language);return {};}
      this.groupId=mentioned[0].id;this.actorId=this.actors.get(this.groupId)||null;this.phase=this.actorId?'entry':'identity';
    }
    if(this.phase==='identity'){
      if(matchMember(text,this.group).length===1)return this.selectIdentity(text);
      if(amountInSafely(text)!==null || isBalanceQuery(text) || /paid|spent|split|खर्च|बांट|kharcha|baant/iu.test(text))this.queued=text;
      this.message=prompt('identity',this.language);this.detail=text;return {};
    }
    if(isBalanceQuery(text)){
      if(this.dirty){this.message=prompt('finish',this.language);return {};}
      return {balance:true,groupId:this.groupId,actorId:this.actorId};
    }
    return this.parse(text);
  }
  parse(text){
    const result=this.session?answer(this.session,text,this.groups,this.language):begin(text,this.groupId,this.groups,this.requestId,this.expense,this.actorId,this.language);
    this.session=result;this.phase=result.ready?'preview':result.field==='identity'?'identity':'clarification';this.revision++;this.message=result.prompt;this.detail=result.detail || '';
    return result.ready?{preview:true}:{};
  }
  saved(){this.phase='saved';this.message=prompt('saved',this.language);this.invalidate();}
  failed(message){this.phase='preview';this.message=prompt('failed',this.language);this.detail=message;}
  close(){this.phase='cancelled';this.pending=null;this.invalidate();}
}
function amountInSafely(text){try{return amountIn(text);}catch{return null;}}
