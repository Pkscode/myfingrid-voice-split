import { hindiNumberRoman } from '../numbers.js';

// Labels and spoken-number words for Khata screens. Amounts are shown in figures and words to catch speech errors
// such as pandrah/pachaas (15/50).
const ROMAN = Object.values(hindiNumberRoman); // 0–99 in Hinglish, in order

export function amountWords(paise) {
  if (!Number.isSafeInteger(paise) || paise < 0) return '';
  let n = Math.floor(paise / 100);
  const rest = paise % 100, parts = [];
  for (const [size, word] of [[10_000_000, 'crore'], [100_000, 'lakh'], [1000, 'hazaar'], [100, 'sau']]) {
    const count = Math.floor(n / size);
    if (count) parts.push(`${ROMAN[count]} ${word}`);
    n %= size;
  }
  if (n) parts.push(ROMAN[n]);
  if (rest) parts.push(`${parts.length ? 'aur ' : ''}${ROMAN[rest]} paise`);
  return parts.join(' ') || ROMAN[0];
}

export const LARGE_AMOUNT = 10_000_000; // ₹1 lakh, in paise: such entries need an extra tick before saving.

export const ENTRY_LABELS = {
  credit_sale: 'Udhaar diya', payment_received: 'Jama', purchase_credit: 'Udhaar liya', payment_made: 'Paid against dues',
  expense: 'Expense', adjustment: 'Discount', reversal: 'Reversal', payout_request: 'Payout queued',
};
export const METHOD_LABELS = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', card: 'Card' };
export const shortDate = date => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
