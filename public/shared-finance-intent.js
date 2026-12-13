import {personalPaymentParts} from './personal-payment-words.js';
import {hindiCabNarrative,hindiExpenseNotes} from './hindi-group-draft.js';
import {parseMoney} from './numbers.js';

function paymentToPerson(text) {
  const direct = /^(?:i (?:have |just )?(?:paid|gave|sent|transferred))\s+(?:to\s+)?(.+)$/iu.exec(text);
  if (!direct || /\b(?:for|split|expense|between|among|across)\b/iu.test(direct[1])) return false;
  const value = direct[1].replace(/[.!।]+$/u,'').trim();
  if (/\s+to\s+@?[\p{L}\p{M}]/iu.test(value)) return true;
  try { parseMoney(value); return false; } catch { /* A total on its own has no named recipient. */ }
  const words=value.split(/\s+/u);
  for (let i=1; i<words.length; i++) {
    const name=words.slice(0,i).join(' ');
    if (!/^@?[\p{L}\p{M}_][\p{L}\p{M}\d_ '’-]*$/u.test(name)) break;
    if (/\b(?:rs|inr|rupees?|cash|about|around|exactly|the)\b/iu.test(name)) break;
    try { parseMoney(words.slice(i).join(' ')); return true; } catch { /* Try a longer name. */ }
  }
  return false;
}

// An allocation clause can say "owes" inside a new expense. Classify the whole request first.
export function sharedFinanceIntent(words) {
  const text = words.normalize('NFKC').trim();
  const {sent}=personalPaymentParts(text);
  if(/\b(?:do not|don['’]?t|suppose|assuming|imagine|hypothetically|perhaps|maybe|shayad|maan lo|man lo)\b|मान लो|शायद|कल्पना/iu.test(text))return 'info';
  const balance = /\b(?:balances?|owe[sd]?|outstanding|hisaab|hisab|bakaaya|bakaya)\b|बकाया|हिसाब|\bkitn[ae]\b.*\bdena\b|कितन[ेा].*देने/iu.test(text);
  const question = /[?？]|^(?:how|who|what|why|when|can|did|could|is|are|kya|kaise|kitna|kisne)\b|क्या|कैसे|कितना|किसने|\bkya\s*$/iu.test(text);
  if (question) return balance && !/\bhow (?:do|can) I (?:add|record|split)\b/iu.test(text) ? 'ledger' : 'info';
  if (/\b(?:did not|have not|never|didn['’]t|haven['’]t|nahi[n]?)\s+(?:pay|receive|send|paid|received|diye|diya)\b|(?:नहीं|नही)\s*(?:दिए|दिया|मिले)|\b(?:if|agar|would|might|never)\b|अगर/iu.test(text)) return 'info';
  if (/\b(?:repaid|repay(?:ment)?|pay back|paid back|settle(?:d|ment)?|reimburse(?:d|ment)?)\b|चुकाना|निपटाना/iu.test(text)) return 'settle';
  const cab=hindiCabNarrative(text);
  if(cab&&hindiExpenseNotes(cab.tail,cab.names))return 'expense';
  if(sent)return sent[3]?'settle':'ambiguous-payment';
  if (paymentToPerson(text)) return 'ambiguous-payment';
  if (/^(?:change|remove|actually|correct|undo)\b/iu.test(text)) return 'info';
  const bill = /\b(?:paid|spent|expenses?|split|kharch\w*|diye|diya|maine|bharwaya|baant\w*|baat\w*)\b|खर्च|मैंने|दिए|दिये|बाँट|बांट/iu.test(text);
  if (bill) return 'expense';
  if (balance) return 'ledger';
  return /₹|\d|\b(?:rupaye|rupees?)\b|रुपए|रुपये/u.test(text) ? 'expense' : null;
}
