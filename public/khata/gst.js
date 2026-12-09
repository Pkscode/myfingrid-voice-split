// GST tagging (plan section 5.5). Tax details for the merchant's own books: never a GST tax invoice or an e-invoice.
// Amounts are integer paise and rates are basis points (1800 = 18%). Pure functions; no network lookups.
export const GST_DISCLAIMER = 'GST details are for your own records. This app does not make GST tax invoices or e-invoices.';
export const GST_2_0 = '2025-09-22';
// Entries that can carry GST: sales on credit, purchases and expenses. Payments settle them and carry none.
export const GST_TYPES = ['credit_sale', 'purchase_credit', 'expense'];
// Rates by date. This is configuration: a new slab or a changed date is a new row, never new logic.
export const GST_RATES = [
  { rateBp: 0, from: '2017-07-01', to: null },
  { rateBp: 500, from: '2017-07-01', to: null },
  { rateBp: 1800, from: '2017-07-01', to: null },
  { rateBp: 4000, from: GST_2_0, to: null },
  { rateBp: 1200, from: '2017-07-01', to: '2025-09-21' },
  { rateBp: 2800, from: '2017-07-01', to: '2025-09-21' },
  { rateBp: 300, from: '2017-07-01', to: null }, // gold and silver
  { rateBp: 25, from: '2017-07-01', to: null }, // rough precious stones
];
const SPECIAL = [300, 25];
// What to offer when a removed slab is said for a current entry.
const REPLACED = { 1200: [500, 1800], 2800: [1800, 4000] };

export const rateText = rateBp => `${rateBp / 100}%`;
export const rateValid = (rateBp, on) => GST_RATES.some(r => r.rateBp === rateBp && r.from <= on && (r.to === null || on <= r.to));
// The usual slabs on a date, for a question's choices.
export const ratesOn = on => GST_RATES.filter(r => !SPECIAL.includes(r.rateBp) && rateValid(r.rateBp, on)).map(r => r.rateBp).sort((a, b) => a - b);
// Why a rate can't be used on this date, with the rates to offer instead; null when it can.
export function rateProblem(rateBp, on) {
  if (rateValid(rateBp, on)) return null;
  if (on < GST_RATES[0].from) return { message: 'GST began on 1 Jul 2017; this entry is older.', choices: [] };
  if (REPLACED[rateBp] && on >= GST_2_0) return { message: `${rateText(rateBp)} was removed on 22 Sep 2025. ${REPLACED[rateBp].map(rateText).join(' or ')}?`, choices: REPLACED[rateBp] };
  if (GST_RATES.some(r => r.rateBp === rateBp)) return { message: `${rateText(rateBp)} did not apply on this entry’s date. Which rate?`, choices: ratesOn(on) };
  return { message: `${rateText(rateBp)} is not a GST rate. Which rate?`, choices: ratesOn(on) };
}

// Round half up for a non-negative fraction n / d.
const roundHalfUp = (n, d) => Math.floor((2 * n + d) / (2 * d));
// Splits one amount. Inclusive: the tax is inside the amount. Exclusive: the amount is the taxable value and tax is
// added on top. Same state: CGST + SGST, the odd paisa to SGST. Another state: IGST. Always taxable + taxes = total.
export function splitGst({ amount, rateBp, inclusive, interState }) {
  const taxable = inclusive ? roundHalfUp(amount * 10000, 10000 + rateBp) : amount;
  const tax = inclusive ? amount - taxable : roundHalfUp(amount * rateBp, 10000);
  const cgst = interState ? 0 : Math.floor(tax / 2);
  return { total: taxable + tax, taxable, cgst, sgst: interState ? 0 : tax - cgst, igst: interState ? tax : 0 };
}

// GST state codes (first two characters of a GSTIN). 25 and 28 are older codes still found on registrations.
export const GST_STATES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', 10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland', 14: 'Manipur', 15: 'Mizoram',
  16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal', 20: 'Jharkhand', 21: 'Odisha', 22: 'Chhattisgarh', 23: 'Madhya Pradesh',
  24: 'Gujarat', 25: 'Daman and Diu', 26: 'Dadra and Nagar Haveli and Daman and Diu', 27: 'Maharashtra', 28: 'Andhra Pradesh (old)', 29: 'Karnataka',
  30: 'Goa', 31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu', 34: 'Puducherry', 35: 'Andaman and Nicobar Islands', 36: 'Telangana',
  37: 'Andhra Pradesh', 38: 'Ladakh', 97: 'Other Territory',
};
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN = /^(\d{2})[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
// The 15th character: a mod-36 check over the first 14, weighting alternate characters 1 and 2.
export function gstinCheckChar(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = CHARS.indexOf(first14[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}
// Spaces removed and capital letters, as a GSTIN is stored.
export const normalGstin = text => String(text ?? '').replace(/\s+/gu, '').toUpperCase();
// Format, state code and check character, offline; null when valid.
export function gstinProblem(gstin) {
  const m = typeof gstin === 'string' ? GSTIN.exec(gstin) : null;
  if (!m) return 'A GSTIN has 15 characters: state code, PAN, entity number, Z and a check character.';
  if (!GST_STATES[m[1]]) return 'The first two digits are not an Indian GST state code.';
  if (gstinCheckChar(gstin.slice(0, 14)) !== gstin[14]) return 'The last character does not match. Check the GSTIN for a typing mistake.';
  return null;
}
// A made-up GSTIN for the demo shop: “ZZZZZ” can never begin a real PAN, so this belongs to no one.
export const DEMO_GSTIN = `27ZZZZZ9999Z1Z${gstinCheckChar('27ZZZZZ9999Z1Z')}`;
export const gstinState = gstin => GST_STATES[gstin.slice(0, 2)];

// HSN codes are checked for length only (4, 6 or 8 digits); there is no lookup service.
export const hsnValid = hsn => typeof hsn === 'string' && /^\d{4}(?:\d{2}){0,2}$/u.test(hsn);

// ---- Words. Text is already prepared (Latin letters, Western digits); Hindi “जीएसटी” reads as “jiesati”.
const MENTION = /(?<![a-z])(?:[ics]?gst|jiesati|jiesti)(?![a-z])/u;
const PCT = String.raw`(\d{1,2}(?:\.\d{1,2})?)\s*(?:%|percent(?![a-z])|per\s+cent(?![a-z])|pratishat(?![a-z]))`;
const G = String.raw`(?:[ics]?gst|jiesati|jiesti)`;
const RATE_NEAR = new RegExp(String.raw`${PCT}\s*(?:ka\s+|wala\s+)?${G}|${G}\s*(?:@|at|of|rate|ka)?\s*${PCT}`, 'u');
const OPT = String.raw`(?:\d{1,2}(?:\.\d{1,2})?\s*(?:%|percent|pratishat)\s*)?`;
const INCLUSIVE = new RegExp(String.raw`${G}\s+${OPT}(?:milaa?ke|mila\s*ke|mila\s*kar|milakar|included|inclusive|including|ke\s+saath|sahit|samet|shamil)(?![a-z])|(?:including|incl\.?|inclusive\s+of|with|milaa?ke|mila\s*ke)\s+${OPT}${G}`, 'u');
const EXCLUSIVE = new RegExp(String.raw`(?:plus|\+|aur|upar\s+se|extra)\s*${OPT}${G}|${G}\s+${OPT}(?:alag|extra|upar\s+se|separate|on\s+top|add|excluded|exclusive|excluding)(?![a-z])|(?:excluding|excl\.?|exclusive\s+of)\s+${OPT}${G}`, 'u');
const INTER = /(?<![a-z])igst(?![a-z])|inter[\s-]?state|(?:doosre|dusre|doosra|dusra|other|another|bahar\s+ke|outside)\s+(?:state|rajya|pradesh)/u;
const INTRA = /(?<![a-z])[cs]gst(?![a-z])|intra[\s-]?state|(?:same|apne|isi)\s+(?:state|rajya)/u;
const HSN = /(?<![a-z])hsn\s*(?:code|no\.?|number)?\s*[:#-]?\s*(\d{2,10})(?!\d)/u;

const basisPoints = text => { const [whole, part = ''] = text.split('.'); return Number(whole) * 100 + Number(part.padEnd(2, '0')); };
// What the words say about GST, or null when GST is not mentioned. Unsaid parts stay null and become questions.
export function gstIn(prepared) {
  const text = String(prepared ?? '').toLowerCase();
  if (!MENTION.test(text)) return null;
  const near = RATE_NEAR.exec(text), all = [...text.matchAll(new RegExp(PCT, 'gu'))];
  const rate = near ? near[1] ?? near[2] : all.length === 1 ? all[0][1] : null;
  const inc = INCLUSIVE.test(text), exc = EXCLUSIVE.test(text), inter = INTER.test(text), intra = INTRA.test(text);
  return { rateBp: rate ? basisPoints(rate) : null, inclusive: inc === exc ? null : inc, interState: inter === intra ? null : inter, hsn: HSN.exec(text)?.[1] ?? null };
}
// A short answer to “which rate?”: “18”, “18%”, “18 percent GST”.
export function rateAnswer(prepared) {
  const m = new RegExp(String.raw`^(\d{1,2}(?:\.\d{1,2})?)\s*(?:%|percent|per\s+cent|pratishat)?(?:\s*${G})?$`, 'u').exec(String(prepared ?? '').trim().toLowerCase());
  return m ? basisPoints(m[1]) : null;
}
// A short answer to “inside or on top?”.
export function inclusiveAnswer(prepared) {
  const text = String(prepared ?? '').toLowerCase();
  const inc = /(?<![a-z])(?:milaa?ke|mila\s*ke|included|inclusive|including|andar|inside|shamil)(?![a-z])/u.test(text);
  const exc = /(?<![a-z])(?:plus|upar|on\s+top|alag|extra|exclusive|excluding|add)(?![a-z])|\+/u.test(text);
  return inc === exc ? null : inc;
}

// GST on entries in a date range, for the merchant's own summary: tax on sales (output) and on purchases and
// expenses (input). Reversed entries are left out.
export function gstSummary(entries, from, to) {
  const sum = () => ({ count: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 });
  const out = { sales: sum(), purchases: sum() };
  for (const e of entries) {
    if (!e.tax || e.status === 'void' || e.occurredOn < from || e.occurredOn > to) continue;
    const s = e.type === 'credit_sale' ? out.sales : out.purchases;
    s.count++; s.taxable += e.tax.taxable; s.cgst += e.tax.cgst; s.sgst += e.tax.sgst; s.igst += e.tax.igst;
  }
  return out;
}
