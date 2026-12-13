// Invoice turns are atomic draft changes. Existing split and receipt engines remain the financial authority.
import {clean,matchMember} from './language.js';
import {numericAmounts,parseMoney} from './numbers.js';
import {prepareWords} from './auto-language.js';
import {personalExpenseWords} from './personal-expense-words.js';
import {invoiceAllocation} from './conversation.js';
import {readReceiptWords,applyReceiptWords,linesIn} from './receipt-words.js';
import {guessTag,chargeScope,CHARGE_TAG,MAX_ITEMS,planReceipt,invoiceChargeAmount} from './receipt-split.js';
const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&');
const normal=text=>clean(personalExpenseWords(prepareWords(text,{spoken:true,fallback:'en'}).text)).replace(/\brs\.\s*/giu,'₹');
const amount=value=>{const n=parseMoney(value.replace(/\s+(?:kar do|kardo|karo|hai|hain|hona chahiye)$/iu,''));if(n<=0||n>1_000_000_000)throw Error('Say a positive amount in rupees.');return n;};
const totalPattern=/^(?:the\s+)?(?:(?:grand\s+)?total(?:\s+(?:is|hoga|hai))?|bill\s+(?:total|amount)(?:\s+is)?|kul(?:\s+(?:total|bill))?)\s+(.+)$/iu;
const allocation=/\b(?:equal(?:ly)?|evenly|barabar|between|among|ratio|owes?|pays?|percent|hissa|hisse|baaki|baki|rest|split|share)\b|%/iu;
const monetary=/(?:₹\s*|\brs\.?\s*|\binr\s*)?\d[\d,]*(?:\.\d{1,2})?(?:\s*(?:rupees?|rupaye|rupay|rupe|rupaya))?/iu;
const restricted=/[?？]|\b(?:if|agar|maybe|shayad|suppose|hypothetical|do not|don't|never|mat|nahi jod|not add|repay|repaid|settle|refund|wapas|waapas|udhar|loan|dollar|usd|eur)\b/iu;
function pickPerson(text,group,actorId){const matches=matchMember(text.trim(),group,actorId);if(matches.length!==1)throw Error('Which member is “'+text.trim()+'”? Use their exact name or @username.');return matches[0].id;}
function target(clause,lines){
  let source=clause.replace(/^(?:actually\s+|change\s+|correct\s+|update\s+|remove\s+|delete\s+|hata do\s+|hatao\s+)/iu,'');
  const ordinal=source.match(/^(first|second|third|fourth|fifth|pehle|pehla|dusra|doosra|teesra)\s+/iu);
  if(ordinal)source=source.slice(ordinal[0].length);
  const found=linesIn(source,lines.map(line=>({...line,name:normal(line.name)}))).found;
  if(!found.length)return null;
  const indexes={first:0,pehle:0,pehla:0,second:1,dusra:1,doosra:1,third:2,teesra:2,fourth:3,fifth:4};
  const index=ordinal?indexes[ordinal[1].toLowerCase()]:null;
  if(found.length!==1&&index===null)throw Error('Which “'+found[0].name+'” line? Say first or second, or edit that line.');
  const selected=index===null?found[0]:found[index];if(!selected)throw Error('That numbered invoice line was not found.');
  const line=lines.find(line=>line.id===selected.id);
  const name=normal(line.name),allWords=name.split(/\s+/u);
  const exact=new RegExp('(?:^|\\s)'+esc(name)+'(?=\\s|$)','iu');
  let tail=source.replace(exact,' ').trim();
  if(tail===source){const unique=allWords.filter(word=>word.length>=4&&new RegExp('\\b'+esc(word)+'\\b','iu').test(source));if(unique.length!==1)throw Error('Say the full invoice item name.');tail=source.replace(new RegExp('\\b'+esc(unique[0])+'\\b','iu'),' ').trim();}
  return {line,tail};
}
function clauses(text,model,group){
  const pieces=text.split(/;|\n|[।!?]|\.(?!\d)|\b(?:and then|aur phir|phir|then)\b/iu).map(s=>s.trim()).filter(Boolean),out=[];
  const people=group.members.map(m=>esc(normal(m.name))).concat(['i','me','main']).join('|');
  const nextItem='(?!(?:'+people+')\\b)[\\p{L}\\p{M}][\\p{L}\\p{M} \\d_-]{0,58}\\s+(?:₹\\s*)?\\d';
  const connectors=new RegExp('(?<!\\d),\\s*|,\\s+(?!\\d)|\\s+(?:and|aur)\\s+(?=(?:paid by|payer|total|grand total|split (?:the )?(?:whole |entire )?bill)\\b|'+nextItem+')','iu');
  for(const part of pieces){
    for(const [pieceIndex,piece] of part.split(connectors).entries()){
      const knownMember=group.members.some(m=>normal(piece).startsWith(normal(m.name)+' '));
      const startsLine=/^(?:add|include|item|line|total|grand total|bill total|paid by|payer|discount|round off|gst|cgst|sgst|vat|tip|service charge)\b/iu.test(piece)||(!knownMember&&new RegExp(monetary.source,'iu').test(piece));
      if(pieceIndex&&out.length&&!startsLine&&!linesIn(piece,model.lines.map(l=>({...l,name:normal(l.name)}))).found.length)out[out.length-1]+=', '+piece;
      else out.push(piece);
    }
  }
  return out;
}
export function invoiceTurn(words,model,{actorId=null}={}){
  try{
    if(typeof words!=='string'||!words.trim()||words.length>800)throw Error('Use one invoice turn of up to 800 characters.');
    const text=normal(words);if(restricted.test(text))throw Error('State the invoice change you want. No hypothetical, payment or negated action was applied.');
    const next=structuredClone(model),group=next.group,changes=[];let adjustment=null,saidPayer=null,saidTotal=null;
    const id=()=>{let n=1;while(next.lines.some(l=>l.id==='spoken-'+n))n++;return 'spoken-'+n;};
    for(let clause of clauses(text,next,group)){
      const correction=/^actually\s+/iu.test(clause),another=/^(?:add|include) another\s+/iu.test(clause);
      if(another)clause=clause.replace(/^((?:add|include)) another\s+/iu,'$1 ');
      clause=clause.replace(/^(?:and|aur)\s+/iu,'').replace(/^actually\s+/iu,'').trim();if(!clause)continue;
      if(/^(?:split by items|use item allocations|item wise split|itemwise split)$/iu.test(clause)){delete next.allocation;changes.push('Item allocations restored');continue;}
      const global=clause.match(/^(?:(?:split|share|divide) (?:the )?(?:whole |entire )?(?:bill|invoice|everything|all items)|(?:poora|pura|pure) (?:bill|bil)(?: ko)?)\s+(.+)$/iu);
      if(global){const items=next.lines.filter(l=>l.tag!==CHARGE_TAG),charges=next.lines.filter(l=>l.tag===CHARGE_TAG);const total=next.printedTotal??items.reduce((s,l)=>s+l.amount,0)+charges.reduce((s,l)=>s+invoiceChargeAmount(items,l),0);if(!total)throw Error('Read the invoice line amounts before splitting the whole bill.');const parts=invoiceAllocation(global[1],{group,actorId,amount:total,payerId:next.payerId});next.people=group.members.map(m=>m.id).filter(id=>next.people.includes(id)||parts.people.includes(id));next.allocation=parts.split||{method:'shares',entries:parts.people.map(memberId=>({memberId,weight:1}))};changes.push('Whole bill allocation updated');continue;}
      if(/^(?:everyone|all members|sab|sabhi)(?: (?:ate|was there|at the meal|were there|the|khaye|khaya|aaye))?$/iu.test(clause)){next.people=group.members.map(p=>p.id);changes.push('Everyone included at the meal');continue;}
      const total=clause.match(totalPattern);if(total){const value=amount(total[1]);if(saidTotal!==null&&saidTotal!==value&&!correction)throw Error('I heard different bill totals. Say the correct total explicitly.');saidTotal=value;next.printedTotal=value;next.acceptedGap=null;changes.push('Bill total updated');continue;}
      const payer=clause.match(/^(?:paid by|payer(?: is)?|bill paid by)\s+(.+)$/iu)||clause.match(/^(.+?)\s+(?:paid(?: the (?:whole )?bill)?|ne (?:bill )?(?:diya|diye|bhara))$/iu);
      if(payer){const selected=pickPerson(payer[1],group,actorId);if(saidPayer&&saidPayer!==selected&&!correction)throw Error('I heard two bill payers. Are these contributions to one bill?');saidPayer=selected;next.payerId=selected;changes.push('Bill payer updated');continue;}
      const discount=clause.match(/^(?:discount|round off|roundoff)\s+(-?.+)$/iu);
      if(discount){const value=amount(discount[1].replace(/^[-+]/u,''));if(adjustment!==null)throw Error('State one discount or round-off amount.');adjustment=/^discount/iu.test(clause)?-value:/^round ?off\s+-/iu.test(clause)?-value:value;changes.push('Adjustment reviewed');continue;}
      if(/(?<![\p{L}\p{M}])(?:₹\s*)?-\s*\d/u.test(clause))throw Error('Use a positive item amount. State a discount or round-off separately.');
      const selected=another?null:target(clause,next.lines);
      if(selected){
        const {line}=selected;let tail=selected.tail;
        if(/^(?:add|include)\s+/iu.test(clause))throw Error('Is this another '+line.name+' line or a correction? Say “add another” to keep both.');
        if(/\b(?:nahi|nahin|not|doesn't|didn't)\b/iu.test(clause))throw Error('Who should share '+line.name+'? Say the remaining people explicitly.');
        if(/^(?:remove|delete|hata do|hatao)\b/iu.test(clause)){if(tail.replace(/\b(?:from (?:the )?bill|hata do|hatao)\b/giu,'').trim())throw Error('Say only the item to remove.');next.lines=next.lines.filter(l=>l!==line);changes.push(line.name+' removed');continue;}
        tail=tail.replace(/^(?:is|was|amount(?: is)?|to|ka|ki)\s+/iu,'');
        const price=tail.match(new RegExp('^('+monetary.source+')(?:\\s+|$)','iu'));
        if(price){line.amount=amount(price[1]);delete line.basisPoints;line.check=false;tail=tail.slice(price[0].length).replace(/^(?:kar do|kardo|karo|hai)\s*/iu,'').trim();changes.push(line.name+' amount updated');}
        if(tail){
          if(line.tag===CHARGE_TAG)throw Error('State the charge amount and scope explicitly.');
          if(allocation.test(tail)){if(next.allocation)throw Error('A whole bill allocation is active. Say “split by items” before changing item allocations.');const split=invoiceAllocation(tail,{group,actorId,amount:line.amount,payerId:next.payerId});line.people=split.people;next.people=group.members.map(m=>m.id).filter(id=>next.people.includes(id)||split.people.includes(id));if(split.split)line.split=split.split;else delete line.split;changes.push(line.name+' allocation updated');}
          else{if(/\d/u.test(tail))throw Error('Say the item amount before the people, or use explicit share amounts.');const read=readReceiptWords(clause,{group,people:group.members.map(m=>m.id),lines:next.lines,actorId});if(read.question)throw Error(read.question);applyReceiptWords(next,read.actions,who=>group.members.find(m=>m.id===who)?.name||who);next.people=group.members.map(m=>m.id).filter(id=>next.people.includes(id)||read.actions.some(a=>a.kind==='line'&&a.ids.includes(id)));changes.push('Item consumers updated');}
        }else if(!price)throw Error('What should change on '+line.name+'?');
        continue;
      }
      const normalized=numericAmounts(clause),head='^(?:(?:add|include|item|line)\\s+)?(.+?)\\s+';
      const match=normalized.match(new RegExp(head+'(?:₹\\s*|rs\\.?\\s*|inr\\s*)('+monetary.source+')(.*)$','iu'))
        ||normalized.match(new RegExp(head+'(\\d[\\d,]*(?:\\.\\d{1,2})?\\s+(?:rupees?|rupaye|rupay|rupe|rupaya))(.*)$','iu'))
        ||normalized.match(new RegExp(head+'(?:for|worth|amount)\\s+('+monetary.source+')(.*)$','iu'))
        ||normalized.match(new RegExp(head+'('+monetary.source+')(.*)$','iu'));
      if(match){
        const name=match[1].trim();if(name.length>60||/[<>]|\b(?:paid|owe|payment|transfer)\b/iu.test(name)||group.members.some(m=>new RegExp('(?:^|\\s)'+esc(normal(m.name))+'(?:\\s|$)','iu').test(normal(name))))throw Error('Name the invoice item separately from the payer or a member’s share.');
        const tag=guessTag(name),line={id:id(),name,amount:amount(match[2]),tag};let tail=match[3].trim();
        if(tag===CHARGE_TAG){
          line.scope=chargeScope(name);if(/\bon (?:food|drinks|alcohol|everything|all)\b/iu.test(tail)){line.scope=/\bon food\b/iu.test(tail)?'FOOD':/\bon (?:drinks|alcohol)\b/iu.test(tail)?'ALCOHOL':'ALL';tail=tail.replace(/\bon (?:food|drinks|alcohol|everything|all)\b/iu,'').trim();}
          if(/^(?:%|percent|pratishat)/iu.test(tail)){const basis=parseMoney(match[2]);line.basisPoints=basis;tail=tail.replace(/^(?:%|percent|pratishat)\s*/iu,'');line.amount=invoiceChargeAmount(next.lines.filter(l=>l.tag!==CHARGE_TAG),line);}
          if(tail)throw Error('Say the charge amount or percentage and its scope.');
        }else if(tail){const split=invoiceAllocation(tail,{group,actorId,amount:line.amount,payerId:next.payerId});line.people=split.people;next.people=group.members.map(m=>m.id).filter(id=>next.people.includes(id)||split.people.includes(id));if(split.split)line.split=split.split;}
        if(next.lines.length>=MAX_ITEMS+20)throw Error('The invoice has too many lines.');next.lines.push(line);changes.push(name+' added');continue;
      }
      const read=readReceiptWords(clause,{group,people:group.members.map(m=>m.id),lines:next.lines,actorId});if(read.question)throw Error(read.question);changes.push(applyReceiptWords(next,read.actions,who=>group.members.find(m=>m.id===who)?.name||who));next.people=group.members.map(m=>m.id).filter(id=>next.people.includes(id)||read.actions.some(a=>a.kind==='line'&&a.ids.includes(id)));
    }
    const items=next.lines.filter(l=>l.tag!==CHARGE_TAG),charges=next.lines.filter(l=>l.tag===CHARGE_TAG);
    const base=planReceipt({items,charges,people:next.people,preferences:next.preferences,payerId:next.payerId});
    if(adjustment!==null){const targetTotal=base.computed+adjustment;if(targetTotal<=0)throw Error('The adjustment is larger than the bill.');if(next.printedTotal!==null&&next.printedTotal!==undefined&&next.printedTotal!==targetTotal)throw Error('The stated adjustment does not reconcile with the bill total.');next.printedTotal=targetTotal;next.acceptedGap=adjustment;}
    next.acceptedGap=next.acceptedGap??null;
    const gap=next.printedTotal==null?0:next.printedTotal-base.computed;
    planReceipt({items,charges,people:next.people,preferences:next.preferences,payerId:next.payerId,allocation:next.allocation,printedTotal:next.printedTotal??null,acceptGap:next.acceptedGap!==null&&next.acceptedGap===gap});
    return {model:next,message:changes.join('. '),question:null};
  }catch(error){return {model:null,message:'',question:error.message};}
}
