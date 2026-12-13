import {personalPaymentParts} from './personal-payment-words.js';
import {parseMoney} from './numbers.js';
import {spokenHandles} from './shared-group-voice.js';
import {toDevanagari} from './hinglish.js';

// Only an incoming payment addressed to the speaker opens the receipt review.
export function receivedPayment(words) {
  const {words:text,receipt:receivedFrom}=personalPaymentParts(spokenHandles(words.trim()));
  const direct=text.match(/^(.+?)\s+(?:gave|paid|repaid|sent|transferred)\s+me(?:\s+back)?\s+(.+)$/iu);
  const from=text.match(/^(?:i\s+(?:received|got)|i['’]ve\s+received)\s+(.+?)\s+from\s+(.+)$/iu);
  const hindi=text.match(/^(.+?)\s+(?:ne|ने)\s+(?:mujhe|mujhko|मुझे|मुझको)\s+(.+?)\s+(?:diye|diya|diye hain|bheje|दिए|दिये|दिया|भेजे)(?:\s+हैं)?$/iu);
  if(!direct&&!from&&!hindi&&!receivedFrom)return null;
  const payer=(receivedFrom?receivedFrom[1]:from?from[2]:(direct||hindi)[1]).trim();
  const value=(receivedFrom?receivedFrom[2]:from?from[1]:(direct||hindi)[2]).replace(/^back\s+|\s+back$/giu,'').trim();
  // A sentence can mention receipt without asserting it. Never preselect a report for those words.
  if(/[?？]/u.test(words)||/\b(?:if|not|never|who|whether|did|didn't|didn’t|nahi|nahin|split|spent)\b|नहीं|अगर|क्या/iu.test(text)){
    return {payer:'',amount:null};
  }
  let amount=null;
  try { amount=parseMoney(value); } catch { /* The editable amount stays empty. */ }
  return {payer,amount};
}

export function receiptSender(name,members) {
  const fold=value=>String(value||'').normalize('NFKC').trim().toLowerCase();
  const exact=fold(name);
  if(!exact)return null;
  const matches=members.filter(p=>exact==='@'+fold(p.handle)||(!exact.startsWith('@')&&
    [p.handle,p.displayName,toDevanagari(p.displayName||p.handle)].filter(Boolean).some(alias=>fold(alias)===exact)));
  return matches.length===1?matches[0]:null;
}

// An outgoing spoken report starts with a deliberately empty amount if the words do not
// identify a single payment. The manual Settle button can still offer the outstanding balance.
export function outgoingPayment(words, members) {
  const {words:text,sent}=personalPaymentParts(spokenHandles(words));
  if(sent){
    const recipient=receiptSender(sent[1],members);if(!recipient)return null;
    let amount=null;try{amount=parseMoney(sent[2]);}catch{}
    return {recipient,amount};
  }
  const body = text.match(/^(?:(?:i(?:['’]ve| have)?\s+)?(?:just\s+)?(?:pay back|paid(?: back)?|repaid|repay|gave|sent|transferred|settle(?:d)?|reimburse(?:d)?))\s+(.+)$/iu)?.[1];
  if (!body) return null;
  const aliases = members.flatMap(p=>['@'+p.handle,p.handle,p.displayName,toDevanagari(p.displayName||p.handle)]).filter(Boolean);
  const names = [...new Set(aliases)].sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&')).join('|');
  if(!names)return null;
  const first = body.match(new RegExp('^(?:(?:to|with)\\s+)?('+names+')(?:\\s+(.+))?$','iu'));
  const last = body.match(new RegExp('^(.+?)\\s+(?:to|with)\\s+('+names+')$','iu'));
  if (!first && !last) return null;
  const recipient = receiptSender(first ? first[1] : last[2], members);
  if (!recipient) return null;
  const value = first ? first[2] : last[1];
  let amount=null;
  try {amount=parseMoney(value || '');} catch { /* The payer enters the amount in the review. */ }
  return {recipient,amount};
}
