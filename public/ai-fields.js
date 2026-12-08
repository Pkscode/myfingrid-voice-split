import {parseMoney,amountIn} from './numbers.js';
import {canonicalJson} from './domain.js';
import {clean,digits,normalizedName,isSelfReference,mentionedGroups,memberName,isMultiExpenseCommand} from './language.js';
import {prepareWords} from './auto-language.js';
const nullable={type:['string','null']};
const expenseProperties={amountText:nullable,description:nullable,payerText:nullable,participantTexts:{anyOf:[{type:'null'},{type:'array',items:{type:'string'}}]},splitMethod:{type:['string','null'],enum:['equal','unsupported',null]},dateText:nullable};
const expenseSchema={type:'object',additionalProperties:false,required:Object.keys(expenseProperties),properties:expenseProperties};
export const interpretationSchema={type:'object',additionalProperties:false,required:['kind','groupName','memberNames','speakerText','expenses'],properties:{
  kind:{type:'string',enum:['create_group','add_members','expense','unknown']},groupName:nullable,memberNames:{type:'array',items:{type:'string'}},speakerText:nullable,
  expenses:{type:'array',maxItems:5,items:{...expenseSchema,required:['sourceText',...expenseSchema.required],properties:{sourceText:{type:'string'},...expenseProperties}}}
}};
function object(value,keys){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))throw Error('Invalid interpretation format.');}
const string=(value,max)=>value===null||(typeof value==='string'&&value.trim().length>0&&value.length<=max);
export function appears(value,text){
  const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const forms=s=>[clean(s),normalizedName(s),clean(prepareWords(s,{spoken:true}).text)];
  return forms(value).some(name=>forms(text).some(source=>new RegExp('(?:^|[^\\p{L}\\p{N}])'+escape(name)+'(?=$|[^\\p{L}\\p{N}])','u').test(source)));
}
export function validateInterpretation(value,text){
  if(!value||typeof value!=='object')throw Error('Invalid interpretation format.');
  const hasSingle=Object.hasOwn(value,'expense'),hasList=Object.hasOwn(value,'expenses');
  object(value,['kind','groupName','memberNames','speakerText',...(hasSingle?['expense']:[]),...(hasList?['expenses']:[])]);
  if(!hasSingle&&!hasList)throw Error('Invalid interpretation format.');
  if(hasList&&(!Array.isArray(value.expenses)||value.expenses.length>5))throw Error('Use at most five expenses in one review.');
  value={...value,...(!hasSingle?{expense:null}:{})};
  if(value.expenses?.length){
    if(!['create_group','expense'].includes(value.kind))throw Error('Invalid expense batch.');
    const fields=value.expenses.map(item=>{object(item,['sourceText',...Object.keys(expenseProperties)]);const {sourceText,...expense}=item;if(typeof sourceText!=='string'||!sourceText.trim()||sourceText.length>800)throw Error('Missing expense evidence.');if(!text.includes(sourceText))throw Error('Each expense needs separate, unchanged words in order.');return expense;});
    if(value.expense!==null&&!fields.some(expense=>canonicalJson(expense)===canonicalJson(value.expense)))throw Error('Invalid expense batch.');
    // One provider list; normalize to the existing single/batch controller without changing any fields.
    value=fields.length===1?{...value,expense:fields[0],expenses:[]}:{...value,expense:null};
  }
  if(!['create_group','add_members','expense','unknown'].includes(value.kind)||!string(value.groupName,60)||!string(value.speakerText,60)||!Array.isArray(value.memberNames)||value.memberNames.length>20||value.memberNames.some(n=>!string(n,60)||n===null||!appears(n,text)))throw Error('Unverified group or member names.');
  if(value.kind==='create_group'&&value.groupName&&!appears(value.groupName,text))throw Error('The group name was not in your words.');
  if(value.speakerText){
    const identity=text.match(/(?:^|[.!।,]\s*)(?:adding as|I am|I'm|this is|main|मैं)\s+([^.!।,]+)/iu)?.[1];
    if(!identity||!appears(value.speakerText,identity))throw Error('Speaker identity was not explicitly supplied.');
  }
  if(value.expenses?.length){
    if(value.expenses.length<2||value.expense!==null||!['create_group','expense'].includes(value.kind))throw Error('Invalid expense batch.');
    let cursor=0,remainder=text;const normalized=structuredClone(value),starts=[];
    for(const [index,item] of normalized.expenses.entries()){
      object(item,['sourceText',...Object.keys(expenseProperties)]);
      if(typeof item.sourceText!=='string'||!item.sourceText.trim()||item.sourceText.length>800)throw Error('Missing expense evidence.');
      const start=text.indexOf(item.sourceText,cursor);if(start<0)throw Error('Each expense needs separate, unchanged words in order.');starts.push(start);cursor=start+item.sourceText.length;
      const {sourceText,...expense}=item;
      const groupWide=/\b(?:everyone|everybody|all(?: the)? members|all of us|sabhi|sab log)\b|\b(?:among|between)\s+(?:(?:all|the)\s+)*(?:group\s+)?members\b|सभी|सब लोग/iu.test(sourceText);
      const unqualifiedEqual=/\b(?:equal(?:ly)?|evenly|barabar|samaan)\b|बराबर|समान/iu.test(sourceText)&&!(/\b(?:between|among|with|beech|mein)\b|बीच|में/u.test(sourceText));
      const expandedGroup=value.kind==='create_group'&&(groupWide||unqualifiedEqual)&&expense.participantTexts?.every(name=>/^(?:everyone|all members)$/iu.test(name)||value.memberNames.some(member=>normalizedName(member)===normalizedName(name)));
      if(expandedGroup){item.participantTexts=['everyone'];expense.participantTexts=['everyone'];}
      try{validateInterpretation({kind:value.kind,groupName:null,memberNames:[],speakerText:null,expense},sourceText);}catch(error){error.batchIndex=index+1;throw error;}
      remainder=remainder.replace(sourceText,' ');
    }
    const declared=digits(text).match(/\b(2|3|4|5|two|three|four|five|do|teen|chaar|paanch)\s+(?:transactions?|expenses?|kharch[ae])\b|(?:दो|तीन|चार|पांच|पाँच)\s+खर्च/iu)?.[0];
    if(declared){const count=parseMoney(declared.replace(/\s+(?:transactions?|expenses?|kharch[ae]|खर्च)$/iu,''))/100;if(count!==value.expenses.length)throw Error('Some requested expenses were omitted.');remainder=remainder.replace(declared,' ');}
    for(const name of [value.groupName,...value.memberNames].filter(Boolean))remainder=remainder.replaceAll(name,' ');
    if(/\d/u.test(digits(remainder))||amountIn(remainder)!==null)throw Error('Some amount or expense words were omitted.');
    // Quotes can end before the spoken split; retain its tail without crossing the next expense.
    for(const [index,item] of normalized.expenses.entries()){
      item.sourceText=text.slice(starts[index],starts[index+1]??text.length);
      const {sourceText,...expense}=item;
      try{validateInterpretation({kind:value.kind,groupName:null,memberNames:[],speakerText:null,expense},sourceText);}catch(error){error.batchIndex=index+1;throw error;}
    }
    return normalized;
  }
  if(isMultiExpenseCommand(text)&&value.kind!=='unknown')throw Error('Multiple requested expenses need separate proposals.');
  const expense=value.expense;if(expense===null){if(value.kind==='create_group'&&amountIn(text)!==null)throw Error('The expense was omitted.');return structuredClone(value);}
  object(expense,['amountText','description','payerText','participantTexts','splitMethod','dateText']);
  if(!string(expense.amountText,100)||!string(expense.description,120)||!string(expense.payerText,60)||!string(expense.dateText,80)||![null,'equal','unsupported'].includes(expense.splitMethod)||!(expense.participantTexts===null||Array.isArray(expense.participantTexts)&&expense.participantTexts.length<=20&&expense.participantTexts.every(n=>string(n,60)&&n!==null)))throw Error('Invalid expense fields.');
  if(expense.description&&!appears(expense.description,text))throw Error('The description was not in your words.');
  for(const name of [expense.payerText,...expense.participantTexts||[]].filter(Boolean)){
    if(isSelfReference(name)){if(!text.split(/[\s,।.!?;]+/u).some(isSelfReference)&&!(/\b(?:split|share|divide)\b.*\bwith\b/iu.test(text)))throw Error('Unverified personal reference.');}
    else if(/^(?:everyone|all members)$/iu.test(name)){if(value.kind!=='create_group'&&!/\b(?:everyone|everybody|all(?: the)? members|all of us|sabhi|sab log)\b|सभी|सब लोग/iu.test(text))throw Error('Participants were not explicit.');}
    else if(!appears(name,text))throw Object.assign(Error('A named person was not in your words.'),{field:name===expense.payerText?'payer':'participants'});
  }
  if(expense.amountText){
    const amount=parseMoney(expense.amountText),source=amountIn(text);
    const numbers=[...digits(text).replace(/\b20\d\d-\d\d-\d\d\b/g,' ').matchAll(/(?<![\p{L}\p{N}])\d[\d,]*(?:\.\d+)?(?![\p{L}\p{N}])/gu)].map(m=>parseMoney(m[0]));
    if(source!==null?source!==amount:numbers.length!==1||numbers[0]!==amount)throw Error('The amount could not be verified against your words.');
  }
  if(expense.splitMethod!=='unsupported'&&/\b(?:unequal|unequally|percent|percentage|half|quarter|not equally|do not split|barabar nahi|barabar mat|except|excluding|without|chhodkar)\b|%|प्रतिशत|असमान|बराबर\s+(?:नहीं|मत)|छोड़कर/iu.test(text))throw Error('Unsupported split intent.');
  return structuredClone(value);
}
export function interpretationContext(flow,text=''){
  const relevant=mentionedGroups(text,flow.ledger.groups);
  return {mode:'personal',transcript:'',today:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),groups:flow.ledger.groups.filter(g=>flow.contextGroup&&g.id===flow.groupId||relevant.some(r=>r.id===g.id)).map(g=>({id:g.id,name:g.name})),contextGroup:flow.contextGroup?{id:flow.group.id,name:flow.group.name,members:flow.group.members.map(m=>({name:memberName(m)})),speaker:flow.actorId?memberName(flow.group.members.find(m=>m.id===flow.actorId)):null}:null};
}
