// Itemized bill splits (receipt scan plan S1, approved 10 December 2026). Pure and deterministic, in integer paise.
// Each item is shared equally by the people who had it; each tax or charge is shared in proportion to people's pre-tax
// subtotals within its scope; any agreed adjustment (round-off, discount, a gap the person accepted) is spread in
// proportion to running totals. The result always adds up to the bill total to the paisa and is saved as an ordinary
// `exact` split, with a compact `receipt` summary that lets every load recompute and check the same shares.
import { allocate,computeSplit,normalizeSplit } from './split-engine.js';

export const ITEM_TAGS = ['ALCOHOL', 'NON_VEG', 'VEG'];
export const CHARGE_TAG = 'SHARED_TAX_CHARGE';
export const SCOPES = ['ALCOHOL', 'FOOD', 'ALL'];
export const MAX_ITEMS = 80;
const MAX_TOTAL = 1_000_000_000; // ₹1 crore, as for every expense.

export class ReceiptError extends Error {
  constructor(code, message, info = {}) { super(message); this.code = code; Object.assign(this, info); }
}
const fail = (code, message, info) => { throw new ReceiptError(code, message, info); };

// "1,234.5" → 123450. Printed money is read as text and never goes through floating point.
export function toPaise(value) {
  const text = String(value ?? '').trim().replace(/^₹\s*|^rs\.?\s*/i, '').replace(/,/g, '');
  const match = text.match(/^(-)?(\d{1,9})(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const paise = Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'));
  return match[1] ? -paise : paise;
}

// The usual Indian restaurant bill: VAT is charged on alcohol, GST on food, and service or packaging on everything.
// These are only starting points; the review lets people change any line's scope.
export function chargeScope(name) {
  const text = String(name ?? '').toLowerCase();
  if (/\bvat\b/.test(text)) return 'ALCOHOL';
  if (/\b(?:[csiu]gst|gst)\b/.test(text)) return 'FOOD';
  return 'ALL';
}

// A starting tag for a typed-in line, from its name; the review shows it and people change it with one tap.
// The receipt reader (S2) classifies lines itself, so this is only for typing.
export function guessTag(name) {
  const text = String(name ?? '').toLowerCase();
  if (/\b(?:tax|taxes|[csiu]?gst|vat|cess|service|charges?|packing|packaging|delivery|tip)\b/.test(text)) return CHARGE_TAG;
  if (/\b(?:beers?|pints?|wines?|whisk(?:e)?y|vodka|rum|gin|tequila|cocktails?|sangria|pegs?|lager|ale|bira|kingfisher|budweiser|heineken|breezer|champagne|prosecco|scotch|brandy|liquor|alcohol|mojito)\b/.test(text)) {
    return /\b(?:virgin|mocktail)\b/.test(text) ? 'VEG' : 'ALCOHOL';
  }
  if (/\b(?:chicken|mutton|lamb|fish|prawns?|shrimps?|crab|eggs?|omelet(?:te)?|keema|pork|beef|bacon|ham|salami|sausages?|tuna|salmon|seafood|non[- ]?veg|murgh?|gosht|machli|anda)\b/.test(text)) return 'NON_VEG';
  return 'VEG';
}

const inScope = (tag, scope) => scope === 'ALL' || (scope === 'ALCOHOL' ? tag === 'ALCOHOL' : tag !== 'ALCOHOL');

// Who shares an item when nobody has picked people for it: drinks go to those who drink, non-veg dishes to those who
// eat non-veg, and everything else to everyone at the meal. No match means a question, never a guess.
export function autoPeople(tag, people, preferences = {}) {
  if (tag === 'ALCOHOL') return people.filter(id => preferences[id]?.alcohol === true);
  if (tag === 'NON_VEG') return people.filter(id => preferences[id]?.diet !== 'veg');
  return [...people];
}

export function invoiceChargeAmount(items,charge){
  if(charge.basisPoints===undefined)return charge.amount;
  if(!Number.isSafeInteger(charge.basisPoints)||charge.basisPoints<1||charge.basisPoints>10000||!SCOPES.includes(charge.scope))fail('charge','Review the charge percentage and scope.');
  const base=items.filter(item=>inScope(item.tag,charge.scope)).reduce((sum,item)=>sum+item.amount,0);
  const amount=Math.floor((base*charge.basisPoints+5000)/10000);
  if(!Number.isSafeInteger(amount)||amount<1||amount>MAX_TOTAL)fail('charge','The charge needs a positive base and a valid amount.');
  return amount;
}

function spread(amount, weights, ids, payerId) {
  if (!amount) return ids.map(() => 0);
  const parts = allocate(Math.abs(amount), weights, ids, payerId);
  return amount < 0 ? parts.map(part => -part) : parts;
}

// Core arithmetic on a fully decided bill. `items[].people` are member ids; `charges[].scope` is one of SCOPES.
// Returns per-member totals in `order`, keeping members with nothing at 0.
export function shareReceipt({ items, charges = [], adjustment = 0,allocation }, order, payerId) {
  if(allocation){const parts=computeSplit(receiptTotal({items,charges,adjustment}),allocation,payerId);if(parts.some(p=>!order.includes(p.memberId)))fail('people','The bill split names someone outside this bill.');return order.map(memberId=>({memberId,amount:parts.find(p=>p.memberId===memberId)?.amount||0}));}
  const totals = new Map(order.map(id => [id, 0]));
  const subtotals = { ALCOHOL: new Map(), FOOD: new Map(), ALL: new Map() };
  const add = (map, id, value) => map.set(id, (map.get(id) ?? 0) + value);
  for (const item of items) {
    const people = order.filter(id => item.people.includes(id));
    if (!people.length || people.length !== item.people.length) fail('people', `Choose who had ${item.name}.`, { item: item.name });
    const values=item.split?computeSplit(item.amount,item.split,payerId).map(part=>{if(!people.includes(part.memberId))fail('people','The item split names someone outside this item.');return part;}):spread(item.amount,people.map(()=>1),people,payerId).map((amount,i)=>({memberId:people[i],amount}));
    if(values.length!==people.length||new Set(values.map(part=>part.memberId)).size!==people.length)fail('people','The item split must name each consumer once.');
    values.forEach(({memberId:id,amount:value}) => {
      add(totals, id, value);
      for (const scope of SCOPES) if (inScope(item.tag, scope)) add(subtotals[scope], id, value);
    });
  }
  for (const charge of charges) {
    const basis=subtotals[charge.scope];
    if(!basis||![...basis.values()].some(Boolean))fail('charge-scope','No matching items for '+charge.name+'. Review its scope.');
    const ids = order.filter(id => basis.get(id) > 0);
    if (!ids.length) fail('no-items', 'Add at least one item before taxes or charges.');
    spread(charge.amount, ids.map(id => basis.get(id)), ids, payerId).forEach((value, i) => add(totals, ids[i], value));
  }
  if (adjustment) {
    const ids = order.filter(id => totals.get(id) > 0), running = ids.reduce((sum, id) => sum + totals.get(id), 0);
    if (!ids.length || -adjustment >= running) fail('adjustment', 'The discount is larger than the bill.');
    spread(adjustment, ids.map(id => totals.get(id)), ids, payerId).forEach((value, i) => add(totals, ids[i], value));
  }
  return order.map(memberId => ({ memberId, amount: totals.get(memberId) }));
}

const textOk = value => typeof value === 'string' && value.trim() && value.trim().length <= 60 && !/[\u0000-\u001f\u007f]/.test(value);
const amountOk = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_TOTAL;

// The stored summary, rebuilt from known keys only (as normalizeSplit does), so saved data must already be this shape.
export function normalizeReceipt(receipt, memberIds) {
  const members = new Set(memberIds);
  if (!receipt || typeof receipt !== 'object' || !Array.isArray(receipt.items) || !receipt.items.length || receipt.items.length > MAX_ITEMS) fail('invalid', 'This itemized bill is invalid.');
  const charges = receipt.charges ?? [];
  if (!Array.isArray(charges) || charges.length > 20) fail('invalid', 'This itemized bill is invalid.');
  const items = receipt.items.map(item => {
    if (!item || !textOk(item.name) || !amountOk(item.amount) || !ITEM_TAGS.includes(item.tag) || !Array.isArray(item.people) || !item.people.length || new Set(item.people).size !== item.people.length || !item.people.every(id => members.has(id))) fail('invalid', 'This itemized bill is invalid.');
    const split=item.split===undefined?null:normalizeSplit(item.split);
    if(split&&(split.entries.length!==item.people.length||split.entries.some(e=>!item.people.includes(e.memberId))))fail('people','The item split must name each consumer once.');
    if(split)computeSplit(item.amount,split,null);
    return { name: item.name.trim(), amount: item.amount, tag: item.tag, people: [...item.people],...(split?{split}:{}) };
  });
  const value = {
    items,
    charges: charges.map(charge => {
      if (!charge || !textOk(charge.name) || !amountOk(charge.amount) || !SCOPES.includes(charge.scope)) fail('invalid', 'This itemized bill is invalid.');
      if(charge.basisPoints!==undefined&&invoiceChargeAmount(items,charge)!==charge.amount)fail('charge','The charge percentage does not match the invoice items.');
      return { name: charge.name.trim(), amount: charge.amount, scope: charge.scope,...(charge.basisPoints===undefined?{}:{basisPoints:charge.basisPoints}) };
    }),
  };
  if (receipt.adjustment !== undefined) {
    if (!Number.isSafeInteger(receipt.adjustment) || !receipt.adjustment || Math.abs(receipt.adjustment) > MAX_TOTAL) fail('invalid', 'This itemized bill is invalid.');
    value.adjustment = receipt.adjustment;
  }
  if (receipt.merchant !== undefined) {
    if (!textOk(receipt.merchant)) fail('invalid', 'This itemized bill is invalid.');
    value.merchant = receipt.merchant.trim();
  }
  if(receipt.allocation!==undefined){value.allocation=normalizeSplit(receipt.allocation);if(value.allocation.entries.some(e=>!members.has(e.memberId)))fail('people','The bill split names someone outside this bill.');computeSplit(receiptTotal(value),value.allocation,null);}
  return value;
}
export const receiptTotal = receipt => receipt.items.reduce((sum, item) => sum + item.amount, 0) + (receipt.charges ?? []).reduce((sum, charge) => sum + charge.amount, 0) + (receipt.adjustment ?? 0);

// The bill as it is being reviewed. Items carry ids for the screen; `people` on an item is a manual pick that overrides
// the tag rule. Returns everything the review shows, and `draft` only when the bill can be saved as it stands:
//   questions: items nobody is matched to (a drink with no drinkers), each asking "Who had this?"
//   gap:       printed total − computed total; non-zero blocks saving until fixed or accepted as an adjustment.
export function planReceipt({ items = [], charges = [], people = [], preferences = {}, printedTotal = null, acceptGap = false, payerId = null, merchant,allocation=null }) {
  if (items.length > MAX_ITEMS) fail('too-many', `A bill can have at most ${MAX_ITEMS} items.`);
  charges=charges.map(charge=>({...charge,amount:invoiceChargeAmount(items,charge)}));
  const decided = items.map(item => ({ ...item, people: item.people !== undefined ? people.filter(id => item.people.includes(id)) : autoPeople(item.tag, people, preferences), auto: item.people === undefined }));
  const questions = decided.filter(item => !item.people.length).map(item => ({ id: item.id, name: item.name, tag: item.tag }));
  questions.push(...[...items,...charges].filter(line=>line.check).map(line=>({id:line.id,name:line.name,tag:line.tag,code:'amount'})));
  const itemsTotal = items.reduce((sum, item) => sum + item.amount, 0), chargesTotal = charges.reduce((sum, charge) => sum + charge.amount, 0);
  const computed = itemsTotal + chargesTotal, total = printedTotal ?? computed, gap = total - computed;
  const result = { items: decided, questions, itemsTotal, chargesTotal, computed, total, gap, shares: null, draft: null };
  if (!items.length || questions.length) return result;
  const adjustment = gap && acceptGap ? gap : 0;
  const receipt = { items: decided.map(({ name, amount, tag, people: who,split }) => ({ name, amount, tag, people: who,...(split?{split}:{}) })), charges: charges.map(({ name, amount, scope,basisPoints }) => ({ name, amount, scope,...(basisPoints===undefined?{}:{basisPoints}) })), ...(adjustment ? { adjustment } : {}), ...(merchant ? { merchant } : {}),...(allocation?{allocation}:{}) };
  result.shares = shareReceipt(receipt, people, payerId);
  if (gap && !acceptGap) return result;
  if (total <= 0 || total > MAX_TOTAL) fail('total', 'The bill total must be from ₹0.01 to ₹1,00,00,000.');
  const entries = result.shares.filter(share => share.amount > 0).map(share => ({ memberId: share.memberId, amount: share.amount }));
  result.draft = { amount: total, participants: entries.map(entry => entry.memberId), split: { method: 'exact', entries }, receipt: normalizeReceipt(receipt, people) };
  return result;
}

// On every load: a saved receipt must reproduce the expense's shares exactly, with the same payer and members.
// `memberIds` is the group's member order, which is also the order the review used. JSONB may reorder object keys.
const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
export function receiptMatches(expense, memberIds) {
  try {
    if (expense.split?.method !== 'exact' || expense.split.extra !== undefined) return false;
    const receipt = normalizeReceipt(expense.receipt, memberIds);
    if (canonical(receipt) !== canonical(expense.receipt) || receiptTotal(receipt) !== expense.amount) return false;
    const shares = shareReceipt(receipt, memberIds, expense.paidById).filter(share => share.amount > 0);
    const byId=values=>[...values].sort((a,b)=>a.memberId.localeCompare(b.memberId));
    return canonical(byId(shares)) === canonical(byId(expense.shares.map(({ memberId, amount }) => ({ memberId, amount }))));
  } catch { return false; }
}
