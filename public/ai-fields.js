import {parseMoney,amountIn,numericAmounts} from './numbers.js';
import {canonicalJson} from './domain.js';
import {clean,digits,normalizedName,isSelfReference,mentionedGroups,memberName,isMultiExpenseCommand,selfNamed} from './language.js';
import {prepareWords} from './auto-language.js';
const nullable={type:['string','null']};
// Schema v2 adds shares: each person's clause copied literally from the words. The app's calculator does all the maths.
const shareItem={type:'object',additionalProperties:false,required:['nameText','kind','valueText'],properties:{nameText:{type:'string'},kind:{type:'string',enum:['amount','percent','shares','rest']},valueText:nullable}};
const expenseProperties={amountText:nullable,description:nullable,payerText:nullable,participantTexts:{anyOf:[{type:'null'},{type:'array',items:{type:'string'}}]},splitMethod:{type:['string','null'],enum:['equal','exact','percent','shares','unsupported',null]},shares:{anyOf:[{type:'null'},{type:'array',maxItems:20,items:shareItem}]},dateText:nullable};
const METHODS=[null,'equal','exact','percent','shares','unsupported'],SHARE_KIND={exact:'amount',percent:'percent',shares:'shares'};
// A v1 expense (no shares key) still validates; it simply has no per-person clauses.
const withShares=item=>item&&typeof item==='object'&&!Array.isArray(item)&&!Object.hasOwn(item,'shares')?{...item,shares:null}:item;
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
// Literal collective wording, never the same letters inside a name or @username.
export const explicitEveryone=text=>/(?<![@\p{L}\p{M}\p{N}_])(?:everyone|everybody|all(?: the)? members|all of us|sabhi|sab log|sab|सभी|सब)(?![\p{L}\p{M}\p{N}_])/iu.test(text);
export function validateInterpretation(value,text){
  if(!value||typeof value!=='object')throw Error('Invalid interpretation format.');
  const hasSingle=Object.hasOwn(value,'expense'),hasList=Object.hasOwn(value,'expenses');
  object(value,['kind','groupName','memberNames','speakerText',...(hasSingle?['expense']:[]),...(hasList?['expenses']:[])]);
  if(!hasSingle&&!hasList)throw Error('Invalid interpretation format.');
  if(hasSingle&&value.expense)value={...value,expense:withShares(value.expense)};
  if(hasList&&Array.isArray(value.expenses))value={...value,expenses:value.expenses.map(withShares)};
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
  // A trip's name may be put together from its spoken words (“trip … Guwahati” → “Guwahati Trip”), never invented.
  if(value.kind==='create_group'&&value.groupName&&!appears(value.groupName,text)&&!value.groupName.trim().split(/\s+/u).every(word=>appears(word,text)))throw Error('The group name was not in your words.');
  if(value.speakerText){
    const identity=[text.match(/(?:^|[.!।,]\s*)(?:adding as|I am|I'm|this is|main|मैं)\s+([^.!।,]+)/iu)?.[1],selfNamed(text)?.name].filter(Boolean).join(' ');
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
      const groupWide=explicitEveryone(sourceText)||/\b(?:among|between)\s+(?:(?:all|the)\s+)*(?:group\s+)?members\b/iu.test(sourceText);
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
  object(expense,Object.keys(expenseProperties));
  if(!string(expense.amountText,100)||!string(expense.description,120)||!string(expense.payerText,60)||!string(expense.dateText,80)||!METHODS.includes(expense.splitMethod)||!(expense.participantTexts===null||Array.isArray(expense.participantTexts)&&expense.participantTexts.length<=20&&expense.participantTexts.every(n=>string(n,60)&&n!==null)))throw Error('Invalid expense fields.');
  sharesShape(expense);
  if(expense.description&&!appears(expense.description,text))throw Error('The description was not in your words.');
  for(const name of [expense.payerText,...expense.participantTexts||[],...(expense.shares||[]).map(s=>s.nameText)].filter(Boolean)){
    if(isSelfReference(name)){if(!text.split(/[\s,।.!?;—–]+/u).some(isSelfReference)&&!(/\b(?:split|share|divide)\b.*\bwith\b/iu.test(text)))throw Error('Unverified personal reference.');}
    else if(/^(?:everyone|all members)$/iu.test(name)){if(value.kind!=='create_group'&&!explicitEveryone(text))throw Error('Participants were not explicit.');}
    else if(!appears(name,text))throw Object.assign(Error('A named person was not in your words.'),{field:name===expense.payerText?'payer':'participants'});
  }
  if(expense.shares)shareValues(expense,text);
  else if(expense.amountText){
    const amount=parseMoney(expense.amountText),source=amountIn(text);
    const numbers=[...digits(text).replace(/\b20\d\d-\d\d-\d\d\b/g,' ').matchAll(/(?<![\p{L}\p{N}])\d(?:[\d,]*\d)?(?:\.\d+)?(?![\p{L}\p{N}])/gu)].map(m=>parseMoney(m[0]));
    if(source!==null?source!==amount:numbers.length!==1||numbers[0]!==amount)throw Error('The amount could not be verified against your words.');
  }
  // Exclusions and fractions stay unsupported; uneven words are fine only when every clause was copied into shares.
  if(expense.splitMethod!=='unsupported'&&(/\b(?:half|quarter|except|excluding|without|chhodkar)\b|छोड़कर/iu.test(text)||!expense.shares&&/\b(?:unequal|unequally|percent|percentage|not equally|do not split|barabar nahi|barabar mat)\b|%|प्रतिशत|असमान|बराबर\s+(?:नहीं|मत)/iu.test(text)))throw Error('Unsupported split intent.');
  return structuredClone(value);
}
function sharesShape(expense){
  const shares=expense.shares,method=expense.splitMethod;
  if(shares===null){if(SHARE_KIND[method])throw Error('Invalid split shares.');return;}
  if(!Array.isArray(shares)||!shares.length||shares.length>20||!SHARE_KIND[method])throw Error('Invalid split shares.');
  const seen=new Set();
  for(const item of shares){
    object(item,['nameText','kind','valueText']);
    if(!string(item.nameText,60)||item.nameText===null||/^(?:everyone|all members)$/iu.test(item.nameText.trim()))throw Error('Invalid split shares.');
    if(item.kind==='rest'?item.valueText!==null||method==='shares':item.kind!==SHARE_KIND[method]||typeof item.valueText!=='string')throw Error('Invalid split shares.');
    const key=isSelfReference(item.nameText)?'me':normalizedName(item.nameText);if(seen.has(key))throw Error('Invalid split shares.');seen.add(key);
  }
  if(shares.every(s=>s.kind==='rest'))throw Error('Invalid split shares.');
}
const SHARE_WORDS={1:/\b(?:one|ek|single)\b|एक/iu,2:/\b(?:two|do|double|twice)\b|दो/iu,3:/\b(?:three|teen|triple)\b|तीन/iu,4:/\b(?:four|chaar|char)\b|चार/iu,5:/\b(?:five|paanch)\b|पांच|पाँच/iu};
// Every number the model copied must be in the words, and every spoken number must land somewhere: nothing invented, nothing dropped.
function shareValues(expense,text){
  const spoken=numericAmounts(text).replace(/\b20\d\d-\d\d-\d\d\b/g,' '),pool=[],percents=[];
  for(const m of spoken.matchAll(/(?<![\p{L}\p{N}.,])(\d(?:[\d,]*\d)?(?:\.\d+)?)(?![\p{L}\p{N}])(\s*(?:%|percent\b|per\s*cent\b|pratishat\b|प्रतिशत))?/giu)){
    if(m[2]){percents.push(Number(m[1]));continue;}
    try{pool.push({raw:m[1].replace(/,/g,''),paise:parseMoney(m[1])});}catch{pool.push({raw:m[1],paise:null});}
  }
  const each=/\b(?:each|both|har\s+ek|dono|donon|per\s+head)\b|दोनों|प्रत्येक|हर\s+एक/iu.test(text),used=new Set();
  const take=(list,match)=>{const i=list.findIndex(match);return i<0?false:(list.splice(i,1),true);};
  if(expense.amountText){const total=parseMoney(expense.amountText);if(!take(pool,n=>n.paise===total))throw Error('The amount could not be verified against your words.');}
  for(const {kind,valueText:v} of expense.shares){
    if(kind==='rest'){if(!/\b(?:rest|remaining|remainder|balance|baaki|baki|bacha|bachi)\b|बाकी|बाक़ी|बचा/iu.test(text))throw Error('A split value was not in your words.');continue;}
    let found;
    if(kind==='amount'){if(!/^\d[\d,]*(?:\.\d{1,2})?$/u.test(v))throw Error('Invalid split shares.');const paise=parseMoney(v);found=take(pool,n=>n.paise===paise)||each&&used.has('a'+paise);used.add('a'+paise);}
    else if(kind==='percent'){if(!/^\d{1,3}(?:\.\d{1,2})?$/u.test(v)||!(Number(v)>0&&Number(v)<=100))throw Error('Invalid split shares.');found=take(percents,n=>n===Number(v))||each&&used.has('p'+v);used.add('p'+Number(v));}
    else{if(!/^\d{1,2}$/u.test(v)||!(Number(v)>0))throw Error('Invalid split shares.');found=take(pool,n=>/^\d+$/u.test(n.raw)&&Number(n.raw)===Number(v))||SHARE_WORDS[v]?.test(text)||each&&used.has('s'+v);used.add('s'+Number(v));}
    if(!found)throw Error('A split value was not in your words.');
  }
  if(pool.length||percents.length)throw Error('Each spoken amount must be used once.');
}
export function interpretationContext(flow,text=''){
  const relevant=mentionedGroups(text,flow.ledger.groups);
  return {mode:'personal',transcript:'',today:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),groups:flow.ledger.groups.filter(g=>flow.contextGroup&&g.id===flow.groupId||relevant.some(r=>r.id===g.id)).map(g=>({id:g.id,name:g.name})),contextGroup:flow.contextGroup?{id:flow.group.id,name:flow.group.name,members:flow.group.members.map(m=>({name:memberName(m)})),speaker:flow.actorId?memberName(flow.group.members.find(m=>m.id===flow.actorId)):null}:null};
}
