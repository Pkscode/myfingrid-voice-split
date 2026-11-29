import {VoiceFlow} from './conversation.js';
import {clean, isCancel, isConfirm, isBalanceQuery, mentionedGroups, matchMember, normalizedName, prompt} from './language.js';
import {addMemberNames} from './member-entry.js';
import {commitGroup,commitMembers} from './domain.js';

const trim = text => text.trim().replace(/^[,।.!\s]+|[,।.!\s]+$/gu,'');
const list = text => {
  if(/\b(?:paid|spent|split|confirm|rupees|kharcha)\b|खर्च|पुष्टि/iu.test(text))throw Error('Finish the group or member list first, then add an expense in a new command.');
  return addMemberNames([],trim(text).replace(/\s+(?:ko\s+)?add\s+karo$|\s+को\s+जोड़ो$|\s+ko\s+jodo$/iu,'').split(/\s*(?:,|\band\b|\baur\b|और|\r?\n)\s*/iu).map(trim).filter(Boolean).join(','));
};
export function workspaceIntent(text){
  const value=trim(text);
  let m=value.match(/^(?:please\s+)?(?:create|make|start)\s+(?:(?:a|new|a new)\s+)?group(?:\s+(?:called|named))?(?:\s+(.*))?$/iu);
  if(m){const parts=(m[1]||'').split(/(?:^|\s+)(?:with|including)\s+|[.!।]\s*(?:add|members?\s*(?:are|:))\s+/iu);return {kind:'group',name:trim(parts[0]||''),names:parts[1]||''};}
  // Speech can omit the opening verb; a group name plus an explicit member list still needs review.
  m=value.match(/^(?:a\s+)?group\s+(?:(?:called|named)\s+)?(.+?)\s+(?:with|including)\s+(.+)$/iu);
  if(m)return {kind:'group',name:trim(m[1]),names:m[2]};
  m=value.match(/^(.*?)\s*(?:naam\s+ka\s+|नाम\s+का\s+)?(?:group|ग्रुप|समूह)\s+(?:banao|bana do|बनाओ|बना दो)(?:[.!।]\s*|\s+)?(.*)$/iu);
  if(m)return {kind:'group',name:trim(m[1].replace(/\s*(?:naam ka|नाम का)$/iu,'')),names:m[2]||''};
  m=value.match(/^(?:add|include)\s+(.+?)\s+to\s+(?:the\s+)?(?:group\s+)?(.+)$/iu);
  if(m)return {kind:'members',names:m[1],target:trim(m[2])};
  m=value.match(/^(.+?)\s+(?:mein|me|में)\s+(.+?)\s+(?:ko\s+|को\s+)?(?:add karo|jodo|जोड़ो|शामिल करो)$/iu);
  if(m)return {kind:'members',names:m[2],target:trim(m[1])};
  if(/^(?:show|open)\s+(?:my\s+|all\s+)?groups$|^(?:groups? dikhao|ग्रुप दिखाओ)$/iu.test(value))return {kind:'groups'};
  if(/^(?:show |open )?activity$|^(?:activity dikhao|गतिविधि दिखाओ)$/iu.test(value))return {kind:'activity'};
  if(/^(?:show |open )?(?:about|privacy|help)$/iu.test(value))return {kind:'about'};
  if(/\b(?:simplify|simplification)\b|balances?\s+(?:asaan|saral)|सरल/iu.test(value))return {kind:'simplify',target:value};
  m=value.match(/^(?:open|show|go to)\s+(?:the\s+)?(?:group\s+)?(.+)$/iu) || value.match(/^(.+?)\s+(?:kholo|dikhao|खोलो|दिखाओ)$/iu);
  if(m&&!isBalanceQuery(value))return {kind:'open',target:trim(m[1])};
  if(/^(?:correct|change|edit|update)\b|^(?:सुधारो|बदलो)/iu.test(value))return {kind:'correction',text:value};
  return {kind:isBalanceQuery(text)||/\b(?:paid|pay|spent|covered|bill|cost|split|expense|kharcha|kharch|maine|mene)\b|खर्च|दिए|दिया|बांट|बाँट|\d/u.test(clean(text))?'expense':'unknown'};
}
const confirmations={group:/^(?:confirm group|group save karo|ग्रुप सेव करो)$/iu,members:/^(?:confirm members|members save karo|सदस्य सेव करो)$/iu};
const words={
  welcome:['What would you like to do? Create a group, add members, add an expense or check balances.','क्या करना है? ग्रुप बनाएं, सदस्य जोड़ें, खर्च जोड़ें या बैलेंस देखें।','Kya karna hai? Group banaiye, members ya kharcha add kariye, ya balance dekhiye.'],
  groupName:['What should the group be called?','ग्रुप का नाम क्या रखें?','Group ka naam kya rakhein?'],
  members:['Who should be added? Say full names separated by “and”.','किसे जोड़ना है? पूरे नाम बोलें।','Kisko add karna hai? Poore naam boliye.'],
  group:['Which group?','कौन सा ग्रुप?','Kaunsa group?'],
  review:['Review the group and names, then confirm.','ग्रुप और नाम जांचें, फिर पुष्टि करें।','Group aur naam jaanchiye, phir confirm kariye.'],
  unknown:['Say a group name from the list, or type it.','सूची से ग्रुप का नाम बोलें या लिखें।','List se group ka naam boliye ya type kariye.']
};
export class WorkspaceFlow extends VoiceFlow {
  constructor(options){super(options);this.ledger=options.state;this.contextGroup=Boolean(options.contextGroup);this.mode=options.expense?'expense':'route';this.operation=null;this.actionField=null;this.actionChoices=[];if(this.mode==='route'){this.phase='entry';this.say('welcome');}}
  say(key){this.message=words[key][this.language==='hi'?1:this.language==='hinglish'?2:0];}
  get dirty(){return Boolean(this.operation)||super.dirty;}
  get choices(){return this.mode==='expense'?super.choices:this.actionChoices;}
  get workspaceAction(){return this.operation;}
  parse(text){
    const action=super.parse(text),field=this.session?.field;
    if(['member','payer'].includes(field)&&this.detail&&matchMember(this.detail,this.group,this.actorId).length===0){
      this.detail=`${this.detail} is not in ${this.group.name}. Say cancel, then “Add [full name] to ${this.group.name}”, confirm the member and retry this expense.`;
    }
    return action;
  }
  choose(value){
    if(this.pending||['saving','saved','cancelled'].includes(this.phase))return {};
    if(this.memberWords&&value==='separate-member-words')return this.updateAction(this.operation.name,[...this.memberWords]);
    if(this.memberWords&&value==='keep-member-names')return this.updateAction(this.operation.name,[...this.memberNamesHeard]);
    if(this.memberWords&&value==='enter-full-names'){
      this.memberWords=null;this.actionChoices=[];this.say('members');this.detail='Add one full name at a time below, or separate names with “and”.';return {};
    }
    if(this.mode==='expense')return super.choose(value);return this.submit(value);
  }
  findGroup(text){const exact=this.groups.find(g=>g.id===text||clean(g.name)===clean(text));if(exact)return exact;const found=mentionedGroups(text,this.groups);return found.length===1?found[0]:null;}
  askGroup(intent){this.routeIntent=intent;this.mode='target';this.phase='clarification';this.say('group');this.actionChoices=this.groups.map(g=>({label:g.name,value:g.id}));return {};}
  routeTo(intent,group){
    this.groupId=group.id;this.actorId=this.actors.get(group.id)||null;this.contextGroup=true;this.actionChoices=[];
    if(['open','simplify'].includes(intent.kind)){this.mode='route';this.phase='entry';this.say('welcome');return {navigate:intent.kind,groupId:group.id};}
    if(intent.kind==='members'){
      this.mode='members';this.operation={kind:'members',requestId:this.requestId,groupId:group.id,baseVersion:group.version??1,memberNames:[]};
      return this.updateAction('',intent.names);
    }
    this.mode='expense';this.phase=this.actorId?'entry':'identity';return this.submit(intent.text);
  }
  updateAction(name,names){
    if(['saving','saved','cancelled'].includes(this.phase))return {};
    if(this.memberWords&&Array.isArray(names)&&names.length===0)names=this.memberNamesHeard.join(' and ');
    this.invalidate();this.pending=null;this.revision++;this.detail='';this.actionChoices=[];this.memberWords=null;this.memberNamesHeard=null;
    try{
      if(this.mode==='group')this.operation.name=trim(name).normalize('NFKC').replace(/\s+/gu,' ');
      const parsed=typeof names==='string'?list(names):addMemberNames([],names.join(','));
      const multiword=parsed.filter(name=>/\s/u.test(name)),knownFullName=name=>this.groups.some(group=>group.members.some(member=>normalizedName(member.name)===normalizedName(name)));
      const unclear=(parsed.length===1&&multiword.length>0) || (typeof names==='string'&&!/[,\r\n]/u.test(names)&&parsed.some(name=>!/\s/u.test(name))&&multiword.some(name=>!knownFullName(name)));
      if(this.mode==='group'&&typeof names==='string'&&unclear){
        this.operation.memberNames=[];this.memberNamesHeard=parsed;this.memberWords=parsed.flatMap(name=>name.split(/\s+/u));this.phase='clarification';this.actionField='members';
        this.say('members');this.detail=`I heard “${parsed.join(' and ')}”. Is each word a separate person? Full names can contain spaces.`;
        this.actionChoices=[{label:'Each word is a member',value:'separate-member-words'},parsed.length>1?{label:'Keep full names',value:'keep-member-names'}:{label:'Enter full names instead',value:'enter-full-names'}];return {};
      }
      this.operation.memberNames=parsed;
      if(this.mode==='group'&&(!this.operation.name||this.operation.name.length>60||this.groups.some(g=>clean(g.name)===clean(this.operation.name)))){
        this.actionField='name';this.phase='clarification';this.say('groupName');
        if(this.operation.name)this.detail='Use a new group name in 1–60 characters.';return {};
      }
      if(this.operation.memberNames.length<(this.mode==='group'?2:1)){this.actionField='members';this.phase='clarification';this.say('members');return {};}
      if(this.mode==='group')commitGroup(this.ledger,this.operation);else commitMembers(this.ledger,this.operation);
      this.actionField=null;this.phase='preview';this.say('review');return {workspacePreview:true};
    }catch(error){this.phase='clarification';this.actionField='members';this.detail=error.message;this.say('members');return {};}
  }
  submit(text,ticket={phase:this.phase,revision:this.revision},skipGroup=false){
    if(typeof text!=='string'||!text.trim()||text.length>800||['saving','saved','cancelled'].includes(this.phase))return {};
    if(isCancel(text))return super.submit(text,ticket,skipGroup);
    if(this.pending){if(/^(?:use these words|yehi shabd istemal karo|यही शब्द इस्तेमाल करो)$/iu.test(clean(text)))return this.acceptTranscript();this.message=prompt('review',this.language);return {};}
    if(this.mode==='expense'){
      const next=workspaceIntent(text);
      if(['group','members','groups','activity','about','open','simplify','correction'].includes(next.kind)&&!(next.kind==='correction'&&this.dirty)){
        if(this.dirty){this.message=prompt('finish',this.language);return {};}
        this.mode='route';return this.submit(text,ticket,skipGroup);
      }
      return super.submit(text,ticket,skipGroup);
    }
    if(isConfirm(text)||Object.values(confirmations).some(regex=>regex.test(clean(text)))){
      if(this.operation&&confirmations[this.mode]?.test(clean(text))&&this.phase==='preview'&&ticket.phase==='preview'&&ticket.revision===this.revision){this.phase='saving';return {saveWorkspace:true,operation:structuredClone(this.operation)};}
      this.message=prompt('early',this.language);return {};
    }
    if(this.mode==='group'||this.mode==='members'){
      if(this.mode==='group'){
        const revised=workspaceIntent(text);
        if(revised.kind==='group')return this.updateAction(revised.name,revised.names);
      }
      if(this.memberWords&&/^(?:each word is a member|separate names|alag alag naam|अलग अलग नाम)$/iu.test(clean(text)))return this.choose('separate-member-words');
      if(this.phase==='preview'||/^(?:add|remove|rename|change(?: the)? group name|group ka naam)\b/iu.test(text)||/^ग्रुप का नाम/u.test(text)||/(?:ko add karo|को जोड़ो|ko hatao|को हटाओ)$/iu.test(trim(text))){
        let edit=text.match(/^(?:rename(?: the)? group to|change(?: the)? group name to|group ka naam)\s+(.+?)(?:\s+rakho)?$/iu)||text.match(/^ग्रुप का नाम\s+(.+?)\s+रखो$/u);
        if(edit&&this.mode==='group')return this.updateAction(edit[1],this.operation.memberNames);
        edit=text.match(/^add\s+(.+)$/iu)||text.match(/^(.+?)\s+(?:ko add karo|को जोड़ो)$/iu);
        if(edit){try{return this.updateAction(this.operation.name||'',addMemberNames(this.operation.memberNames,list(edit[1]).join(',')));}catch(error){this.detail=error.message;return {};}}
        edit=text.match(/^remove\s+(.+)$/iu)||text.match(/^(.+?)\s+(?:ko hatao|को हटाओ)$/iu);
        if(edit){const index=this.operation.memberNames.findIndex(name=>clean(name)===clean(edit[1]));if(index<0){this.detail='Say the full name of a new member shown in this preview.';return {};}
          return this.updateAction(this.operation.name||'',this.operation.memberNames.filter((_,i)=>i!==index));}
        this.message='Say “add” or “remove” with a full name, edit below, or confirm.';return {};
      }
      return this.updateAction(this.actionField==='name'?text:this.operation.name,this.actionField==='members'?text:this.operation.memberNames);
    }
    if(this.mode==='target'){
      const group=this.findGroup(text);if(!group){this.say('unknown');return {};}
      return this.routeTo(this.routeIntent,group);
    }
    if(this.mode==='correction'){
      const matches=this.correctionCandidates.filter(e=>e.id===text||clean(e.description)===clean(text));
      if(matches.length!==1){this.message='Choose one expense to correct.';return {};}
      const expense=matches[0];this.expense=expense;this.mode='expense';this.groupId=expense.groupId;this.actorId=this.actors.get(this.groupId)||null;this.phase=this.actorId?'entry':'identity';this.contextGroup=true;
      return super.submit(this.correctionText);
    }
    const intent=workspaceIntent(text);
    if(intent.kind==='unknown'){this.say('welcome');this.detail='Try “Create a group called Goa trip with Priya and Rahul Sharma”.';return {};}
    if(['groups','activity','about'].includes(intent.kind)){this.say('welcome');return {navigate:intent.kind};}
    if(intent.kind==='group'){
      this.mode='group';this.operation={kind:'group',requestId:this.requestId,name:'',memberNames:[]};
      return this.updateAction(intent.name,intent.names);
    }
    if(intent.kind==='correction'){
      const target=this.findGroup(text),groupId=target?.id||(this.contextGroup?this.groupId:null);
      const all=this.ledger.expenses.filter(e=>!groupId||e.groupId===groupId),named=all.filter(e=>clean(text).includes(clean(e.description)));
      this.correctionCandidates=named.length?named:all;this.correctionText=text;this.mode='correction';this.phase='clarification';
      this.actionChoices=this.correctionCandidates.map(e=>({label:`${e.description} · ${e.date} · ${this.groups.find(g=>g.id===e.groupId).name}`,value:e.id}));
      if(named.length===1)return this.submit(named[0].id);
      this.message=all.length?'Which expense should change?':'There are no saved expenses to correct.';return {};
    }
    const explicitGroup=this.findGroup(intent.target||text);
    if(['members','open','simplify'].includes(intent.kind)){
      if(explicitGroup)return this.routeTo(intent,explicitGroup);
      if(this.contextGroup&&intent.kind==='simplify')return this.routeTo(intent,this.group);
      return this.askGroup(intent);
    }
    if(!explicitGroup&&!this.contextGroup)return this.askGroup({kind:'expense',text});
    const group=explicitGroup||this.group;
    this.mode='expense';this.groupId=group.id;this.actorId=this.actors.get(group.id)||null;this.phase=this.actorId?'entry':'identity';
    const identity=text.match(/(?:^|[.!।,]\s*)(?:I am|I'm|adding as|main|मैं)\s+([^.!।]+)[.!।]\s*(.+)$/iu);
    if(identity){const matches=matchMember(identity[1].replace(/\s+(?:hoon|hun|हूँ|हूं)$/iu,''),group);if(matches.length===1){this.selectIdentity(matches[0].id,true);return super.submit(identity[2]);}}
    return super.submit(text);
  }
}
