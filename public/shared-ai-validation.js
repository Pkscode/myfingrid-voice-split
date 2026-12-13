import {sharedFinanceIntent} from './shared-finance-intent.js';
import {receivedPayment} from './shared-receipt-voice.js';
import {personalCorrectionWords} from './personal-correction-words.js';
import {validateInterpretation,interpretationSchema,explicitEveryone} from './ai-fields.js';
import {normalizedName,isCancel,isConfirm} from './language.js';
export const sharedInterpretationSchema=structuredClone(interpretationSchema);
const fields=sharedInterpretationSchema.properties;
fields.memberNames.description='All people explicitly requested for a new group or membership change, verbatim; empty for ordinary expenses. Never infer account names from context.';
fields.speakerText.description='A name explicitly introduced as the speaker, such as an introduction of oneself. A named payer is not a speaker introduction. Otherwise null.';
fields.groupName.description='Literal new group name or selected context group; null when no destination is known.';
const item=fields.expenses.items.properties;
item.sourceText.description='The complete verbatim contiguous expense clause, including its stated purpose, amount, payer and split. Do not crop away known facts. Only the first new-group item may include its member introduction.';
item.amountText.description='The explicitly spoken total of this bill in decimal INR, not an individual share. Null only when that total is absent.';
item.description.description='What this bill paid for: copy the literal purpose phrase from this expense source. Null only when no purpose was stated. Never translate it.';
item.payerText.description='Who actually paid this bill, copied from its words. Keep I/main/maine as me. Null only if not stated; do not infer from speaker context.';
item.participantTexts.description='The explicit consumers of this expense. Use everyone for an explicit all/everyone/sab/sabhi statement; otherwise copy every named consumer. Null only if absent. Do not enumerate context names instead of everyone.';
item.splitMethod.description='The stated allocation: equal for equally/barabar or split between names; exact for individual rupee shares; percent for percentages; shares for ratios/weights; unsupported for unsupported details; null only if unstated.';
item.shares.description='Each explicitly spoken individual share and its literal value, with one rest entry when stated. Null for an equal split. Never calculate missing shares.';
item.dateText.description='Only a spoken date expression; null if unmentioned. Do not insert today from context.';
export function isNewSharedFinancialCommand(text){
 const intent=sharedFinanceIntent(text),correction=personalCorrectionWords(text);
 return !isCancel(text)&&!isConfirm(text)&&!['info','ledger','settle','ambiguous-payment'].includes(intent)&&!receivedPayment(text)&&! /^(?:change|remove|actually|correct|undo)\b/iu.test(correction)&&! /\b(?:do not|don't|never|mat)\b|(?<![\p{L}\p{M}])(?:मत|अगर|शायद)(?![\p{L}\p{M}])/iu.test(text);
}
// “Everyone” may be returned as the complete context member list. Normalize only that exact, source-authorized set.
export function validateSharedInterpretation(raw,text,context={}){
 if(!isNewSharedFinancialCommand(text)&&raw?.kind!=='unknown')throw Error('This is not a new shared financial command.');
 const value=structuredClone(raw),members=context.contextGroup?.members||[];
 const explicitAll=explicitEveryone;
 const complete=list=>Array.isArray(list)&&list.length===members.length&&members.length>0&&new Set(list.map(normalizedName)).size===members.length&&members.every(m=>list.some(n=>normalizedName(n)===normalizedName(m.name)));
 for(const expense of value?.expenses||[]){
  const source=expense.sourceText||text;
  if(expense.participantTexts?.some(n=>/^(?:everyone|all members)$/iu.test(n))&&!explicitAll(source))throw Error('Choose participants explicitly.');
  if(expense.splitMethod==='equal'&&!/\b(?:equal(?:ly)?|evenly|barabar|baraabar|samaan)\b|बराबर|समान|(?:split|share|divide)\b[^.!?।]*\b(?:between|among|with|across)\b/iu.test(source))throw Error('Choose the split method explicitly.');
 }
 if(value?.kind==='expense'&&complete(value.memberNames)&&explicitAll(text))value.memberNames=[];
 if(value?.kind==='expense')for(const expense of value.expenses||[]){if(complete(expense.participantTexts)&&explicitAll(expense.sourceText))expense.participantTexts=['everyone'];}
 return validateInterpretation(value,text);
}
