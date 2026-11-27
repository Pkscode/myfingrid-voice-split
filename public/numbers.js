import { MAX_AMOUNT } from './domain.js';
const small = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const tens = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const scale = { thousand: 1000, lakh: 100000, lakhs: 100000, crore: 10000000, crores: 10000000, million: 1000000 };
export const numberToken = '(?:\\d[\\d,]*(?:\\.\\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakhs?|crores?|million|point|and)';
function underHundred(words) {
  if (words.length === 1 && small[words[0]] !== undefined) return small[words[0]];
  if (words.length === 1 && tens[words[0]]) return tens[words[0]];
  if (words.length === 2 && tens[words[0]] && small[words[1]] > 0 && small[words[1]] < 10) return tens[words[0]] + small[words[1]];
  if (words.length === 1 && /^\d+$/.test(words[0])) return Number(words[0]);
  throw new Error('Please say the amount again, or type it as digits.');
}
function chunk(words) {
  const i = words.indexOf('hundred');
  if (i < 0) return underHundred(words);
  if (i !== 1 || words.lastIndexOf('hundred') !== i) throw new Error('Please type the amount as digits.');
  const head = underHundred(words.slice(0, i));
  if (head <= 0 || head > 99) throw new Error('Please type the amount as digits.');
  return head * 100 + (words.length > i + 1 ? underHundred(words.slice(i + 1)) : 0);
}
export function integerWords(text) {
  const words = text.toLowerCase().replace(/-/g, ' ').split(/\s+/).filter(w => w && w !== 'and');
  if (!words.length) throw new Error('Please provide an amount.');
  let sum = 0, pending = [], lastScale = Infinity;
  for (const w of words) {
    if (scale[w]) {
      if (scale[w] >= lastScale || !pending.length) throw new Error('Please type the amount as digits.');
      sum += chunk(pending) * scale[w]; pending = []; lastScale = scale[w];
    } else pending.push(w);
  }
  return sum + (pending.length ? chunk(pending) : 0);
}
export function parseMoney(raw) {
  if (typeof raw !== 'string' || /^\s*-/.test(raw)) throw new Error('Enter a positive rupee amount.');
  const text = raw.toLowerCase().replace(/₹|\brs\.?\s*|\binr\s*|\brupees?\b/g, '').trim();
  if (text.startsWith('-')) throw new Error('Enter a positive rupee amount.');
  let paise;
  if (/^[\d,.]+$/.test(text)) {
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(text)) throw new Error('Use a valid rupee amount with at most two decimal places.');
    const [whole, fraction = ''] = text.replaceAll(',', '').split('.');
    paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  } else {
    const parts = text.split(/\s+point\s+/);
    if (parts.length > 2) throw new Error('Please type the amount as digits.');
    let fraction = 0;
    if (parts[1]) {
      const digits = parts[1].trim().split(/\s+/).map(w => /^\d$/.test(w) ? Number(w) : small[w]);
      if (digits.length > 2 || digits.some(n => n === undefined || n > 9)) throw new Error('Say at most two digits after point.');
      fraction = Number(digits.join('').padEnd(2, '0'));
    }
    paise = integerWords(parts[0]) * 100 + fraction;
  }
  if (!Number.isSafeInteger(paise) || paise <= 0 || paise > MAX_AMOUNT) throw new Error('Use an amount from ₹0.01 to ₹1,00,00,000.');
  return paise;
}
export function amountIn(text) {
  // shortcut: a bounded English grammar; unsupported phrasing asks for clarification instead of using an AI service.
  const run = `${numberToken}(?:[ -]+${numberToken})*`;
  const currency = [...text.matchAll(new RegExp(`(?:₹|\\brs\\.?\\s*|\\binr\\s*)(${run})|(${run})\\s+rupees?\\b`, 'gi'))];
  if (currency.length > 1) throw new Error('I heard more than one amount. Please enter just the total.');
  let raw = currency[0]?.[1] || currency[0]?.[2];
  if (!raw) raw = text.match(new RegExp(`\\b(?:paid|spent|amount to|amount is|amount|to)\\s+(${run})`, 'i'))?.[1];
  if (!raw) return null;
  const value = parseMoney(raw);
  if (/\bpaise\b/i.test(text)) throw new Error('Please enter rupees with a decimal, for example 12.50.');
  return value;
}
