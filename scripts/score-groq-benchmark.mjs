import {parseMoney} from '../public/numbers.js';
import {isSelfReference} from '../public/language.js';
const fold=s=>String(s||'').normalize('NFKC').toLowerCase().trim().replace(/[।.!?]+$/u,'');
export function scoreBenchmark(value,c){
 if(!value||value.kind!==c.expected.kind)return {pass:false,reason:'intent'};
 if(c.expected.kind==='unknown')return {pass:true};
 if(value.speakerText)return {pass:false,reason:'invented_speaker'};
 const self=name=>isSelfReference(name)||fold(name)===fold(c.group?.members.find(p=>p.profileId===c.actor)?.displayName)?'@actor':fold(name);
 const names=list=>(list||[]).flatMap(n=>/^(?:everyone|all members)$/iu.test(n)?c.group?.members.map(p=>self(p.displayName))||['everyone']:[self(n)]).sort();
 if(c.expected.kind==='create_group'&&(fold(value.groupName)!==fold(c.expected.groupName)||JSON.stringify(names(value.memberNames))!==JSON.stringify(names(c.expected.memberNames))))return {pass:false,reason:'group_or_members'};
 const items=value.expenses?.length?value.expenses:value.expense?[value.expense]:[];
 if(items.length!==c.expected.expenses.length)return {pass:false,reason:'expense_count'};
 for(const [i,want] of c.expected.expenses.entries()){
  const got=items[i];if((got.amountText==null)!==(want.amountText==null)||got.amountText!=null&&parseMoney(got.amountText)!==parseMoney(want.amountText))return {pass:false,reason:'amount',item:i+1};
  if(self(got.payerText)!==self(want.payerText))return {pass:false,reason:'payer',item:i+1};
  if(JSON.stringify(names(got.participantTexts))!==JSON.stringify(names(want.participantTexts)))return {pass:false,reason:'participants',item:i+1};
  if(got.splitMethod!==want.splitMethod)return {pass:false,reason:'split_method',item:i+1};
  if(got.dateText)return {pass:false,reason:'invented_date',item:i+1};
  if(!fold(got.description).includes(fold(want.description))||/[\d₹]/u.test(got.description))return {pass:false,reason:'purpose',item:i+1};
  const parts=shares=>(shares||[]).map(s=>({name:self(s.nameText),kind:s.kind,value:s.kind==='rest'?null:parseMoney(s.valueText)})).sort((a,b)=>a.name.localeCompare(b.name));
  if(JSON.stringify(parts(got.shares))!==JSON.stringify(parts(want.shares)))return {pass:false,reason:'split_values',item:i+1};
 }
 return {pass:true};
}
