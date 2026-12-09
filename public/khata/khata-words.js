import { hindiNumberRoman } from '../numbers.js';

// Labels and spoken-number words for Khata screens. Amounts are shown in figures and words to catch speech errors
// such as पंद्रह/पचास (15/50).
const HINDI = Object.keys(hindiNumberRoman); // 0–99 in Devanagari, in order

export function amountWords(paise) {
  if (!Number.isSafeInteger(paise) || paise < 0) return '';
  let n = Math.floor(paise / 100);
  const rest = paise % 100, parts = [];
  for (const [size, word] of [[10_000_000, 'करोड़'], [100_000, 'लाख'], [1000, 'हज़ार'], [100, 'सौ']]) {
    const count = Math.floor(n / size);
    if (count) parts.push(`${HINDI[count]} ${word}`);
    n %= size;
  }
  if (n) parts.push(HINDI[n]);
  if (rest) parts.push(`${parts.length ? 'और ' : ''}${HINDI[rest]} पैसे`);
  return parts.join(' ') || HINDI[0];
}

export const LARGE_AMOUNT = 10_000_000; // ₹1 lakh, in paise: such entries need an extra tick before saving.

export const ENTRY_LABELS = {
  credit_sale: 'उधार दिया', payment_received: 'जमा', purchase_credit: 'उधार लिया', payment_made: 'Paid against dues',
  expense: 'Expense', adjustment: 'Discount', reversal: 'Reversal', payout_request: 'Payout queued',
};
export const METHOD_LABELS = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', card: 'Card' };
export const shortDate = date => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
