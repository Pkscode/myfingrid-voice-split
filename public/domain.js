import { isReservedMemberName } from './language.js';
import { computeSplit, normalizeSplit } from './split-engine.js';
import { validateRecurring } from './recurring.js';
import { receiptMatches } from './receipt-split.js';
import { validatePreferences } from './meal-preferences.js';
// JSONB may reorder object keys; array order and every value still matter.
export const canonicalJson = value => JSON.stringify(value,(_key,item)=>item && typeof item==='object' && !Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
export const MAX_AMOUNT = 1_000_000_000; // ₹1 crore, in paise.
export const money = (paise) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(paise / 100);
export const today = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export function validDate(value) {
  if (!/^20\d\d-\d\d-\d\d$/.test(value || '')) return false;
  const d = new Date(value + 'T00:00:00Z');
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === value;
}
export function splitEqual(amount, memberIds, payerId) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_AMOUNT) throw new Error('Enter an amount from ₹0.01 to ₹1,00,00,000, with at most two decimal places.');
  if (!Array.isArray(memberIds) || !memberIds.length || new Set(memberIds).size !== memberIds.length) throw new Error('Choose at least one participant, without duplicates.');
  const base = Math.floor(amount / memberIds.length);
  const recipient = memberIds.includes(payerId) ? payerId : memberIds[0];
  return memberIds.map(memberId => ({ memberId, amount: base + (memberId === recipient ? amount % memberIds.length : 0) }));
}
export function validateDraft(draft, groups) {
  if (!draft || typeof draft !== 'object') throw new Error('Invalid expense.');
  const group = groups.find(g => g.id === draft.groupId);
  if (!group) throw new Error('Choose an existing group.');
  const ids = new Set(group.members.map(m => m.id));
  for (const field of ['actorId','createdById','updatedById']) {
    if (draft[field] !== undefined && !ids.has(draft[field])) throw new Error('Attribution must name a member of this group.');
  }
  if (!ids.has(draft.paidById)) throw new Error('Choose a payer from this group.');
  if (!Array.isArray(draft.participants) || !draft.participants.every(id => ids.has(id))) throw new Error('Choose participants from this group only.');
  if (typeof draft.description !== 'string' || !draft.description.trim() || draft.description.trim().length > 120) throw new Error('Describe the expense in 1–120 characters.');
  if (!validDate(draft.date)) throw new Error('Choose a valid calendar date from 2000–2099.');
  if (draft.split == null) return splitEqual(draft.amount, draft.participants, draft.paidById);
  // Non-equal splits list every participant once, in the split's own order.
  if (!Number.isSafeInteger(draft.amount) || draft.amount <= 0 || draft.amount > MAX_AMOUNT) throw new Error('Enter an amount from ₹0.01 to ₹1,00,00,000, with at most two decimal places.');
  const split = normalizeSplit(draft.split);
  if (canonicalJson(split) !== canonicalJson(draft.split) || canonicalJson(split.entries.map(e => e.memberId)) !== canonicalJson(draft.participants)) throw new Error('The split must list each participant once.');
  return computeSplit(draft.amount, split, draft.paidById);
}
export function balances(state, groupId) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) throw new Error('Choose an existing group.');
  const result = group.members.map(m => ({ ...m, net: 0 }));
  const byId = new Map(result.map(m => [m.id, m]));
  function add(id, delta) {
    const next = byId.get(id).net + delta;
    if (!Number.isSafeInteger(delta) || !Number.isSafeInteger(next)) throw new Error('Balance exceeds the safe money limit. Export your data for recovery.');
    byId.get(id).net = next;
  }
  for (const expense of state.expenses.filter(e => e.groupId === groupId)) {
    add(expense.paidById, expense.amount);
    for (const share of expense.shares) add(share.memberId, -share.amount);
  }
  return result;
}
export function commitDraft(state, draft) {
  const shares = validateDraft(draft, state.groups);
  if (typeof draft.requestId !== 'string' || !draft.requestId) throw new Error('This preview expired. Please start again.');
  if (state.applied.includes(draft.requestId)) return state;
  const index = draft.editId ? state.expenses.findIndex(e => e.id === draft.editId && e.groupId === draft.groupId) : -1;
  if (draft.editId && (index < 0 || state.expenses[index].version !== draft.baseVersion)) throw new Error('This expense changed. Reload it before making a correction.');
  if (!draft.editId && state.expenses.some(e => e.id === draft.requestId)) throw new Error('This expense identifier already exists. Start a new entry.');
  if (draft.editId && (!Number.isSafeInteger(draft.baseVersion) || draft.baseVersion < 1)) throw new Error('Invalid correction version.');
  if (!Number.isSafeInteger(state.revision + 1)) throw new Error('Ledger revision limit reached. Export your data.');
  // An itemized bill (receipt-split.js) keeps its item list only while that list still gives exactly these shares;
  // a correction that changes the amount, payer or people saves as an ordinary exact split without it.
  const members = state.groups.find(g => g.id === draft.groupId).members.map(m => m.id);
  const receipt = draft.receipt && receiptMatches({ ...draft, shares }, members) ? { receipt: structuredClone(draft.receipt) } : {};
  const expense = {
    id: draft.editId || draft.requestId, groupId: draft.groupId,
    description: draft.description.trim(), amount: draft.amount, paidById: draft.paidById,
    participants: [...draft.participants], shares, date: draft.date,
    ...(draft.split == null ? {} : { split: normalizeSplit(draft.split) }),
    ...receipt,
    version: draft.editId ? draft.baseVersion + 1 : 1,
    ...(index >= 0 ? (state.expenses[index].createdById ? { createdById: state.expenses[index].createdById } : {}) : (draft.actorId ? { createdById: draft.actorId } : {})),
    ...(index >= 0 && draft.actorId ? { updatedById: draft.actorId } : {}),
  };
  // The first non-equal split upgrades the ledger to schema 3, adding group versions as schema 2 does.
  const upgrade = expense.split && state.schema < 3 ? { schema: 3, groups: state.groups.map(g => ({ ...g, version: g.version ?? 1 })) } : {};
  return {
    ...state, ...upgrade, revision: state.revision + 1, applied: [...state.applied, draft.requestId],
    expenses: index < 0 ? [...state.expenses, expense] : state.expenses.map((e, i) => i === index ? expense : e),
  };
}
export function seedState() {
  const state = {
    schema: 1, revision: 0, applied: [],
    groups: [
      { id: 'flat', name: 'Flatmates', type: 'personal', icon: 'home', color: 'blue', me: 'you', members: [{ id: 'you', name: 'You' }, { id: 'rahul-s', name: 'Rahul Sharma' }, { id: 'priya', name: 'Priya' }, { id: 'rahul-r', name: 'Rahul Singh' }] },
      { id: 'trip', name: 'Goa weekend', type: 'personal', icon: 'sun', color: 'orange', me: 'you', members: [{ id: 'you', name: 'You' }, { id: 'asha', name: 'Asha' }, { id: 'kabir', name: 'Kabir' }] },
      { id: 'studio', name: 'Studio partners', type: 'business', icon: 'case', color: 'purple', me: 'you', members: [{ id: 'you', name: 'You' }, { id: 'meera', name: 'Meera' }, { id: 'dev', name: 'Dev' }] },
    ], expenses: [],
  };
  for (const [groupId, description, amount, paidById, participants] of [
    ['flat', 'Sunday groceries', 84000, 'you', ['you', 'rahul-s', 'priya', 'rahul-r']],
    ['flat', 'Dinner at home', 60000, 'priya', ['you', 'rahul-s', 'priya', 'rahul-r']],
    ['trip', 'Beachside breakfast', 90000, 'asha', ['you', 'asha', 'kabir']],
    ['studio', 'Studio supplies', 150000, 'meera', ['you', 'meera', 'dev']],
  ]) state.expenses.push({ id: 'sample-' + state.expenses.length, version: 1, groupId, description, amount, paidById, participants, shares: splitEqual(amount, participants, paidById), date: today() });
  return state;
}
export function validateState(state) {
  if (!state || ![1,2,3].includes(state.schema) || !Number.isSafeInteger(state.revision) || state.revision < 0 || !Array.isArray(state.groups) || !Array.isArray(state.expenses) || !Array.isArray(state.applied) || !state.applied.every(id => typeof id === 'string' && id) || new Set(state.applied).size !== state.applied.length) throw new Error('Saved data has an unsupported format.');
  const samples = seedState().groups;
  if(state.groups.length<samples.length || state.groups.length>50)throw Error('Saved sample groups are invalid.');
  if(state.schema===1 && canonicalJson(state.groups.slice(0,samples.length)) !== canonicalJson(samples))throw Error('Saved sample groups are invalid.');
  if(state.schema>=2)for(const [index,sample] of samples.entries()){
    const group=state.groups[index];validateMemberGroup(group);
    const expected={...sample,version:group.version,members:[...sample.members,...group.members.slice(sample.members.length)]};
    if(canonicalJson(group)!==canonicalJson(expected))throw Error('Saved sample groups are invalid.');
    for(let i=sample.members.length;i<group.members.length;i++)if(group.members[i].id!==`member-${sample.id}-${i}`)throw Error('Invalid added member identifier.');
  }
  const groupIds=new Set(samples.map(g=>g.id)),groupNames=new Set(samples.map(g=>g.name.toLowerCase()));
  for(const group of state.groups.slice(samples.length)){
    validateCustomGroup(group,state.schema);
    if(groupIds.has(group.id)||groupNames.has(group.name.toLowerCase()))throw new Error('Saved groups must have unique names and identifiers.');
    groupIds.add(group.id);groupNames.add(group.name.toLowerCase());
  }
  const ids = new Set();
  for (const e of state.expenses) {
    if (!e || typeof e.id !== 'string' || !e.id || ids.has(e.id) || !Number.isSafeInteger(e.version) || e.version < 1) throw new Error('Saved expense identifiers are invalid.');
    ids.add(e.id);
    if ('split' in e && (state.schema < 3 || e.split == null)) throw new Error('Saved data has an unsupported format.');
    if ('receipt' in e && !receiptMatches(e, state.groups.find(g => g.id === e.groupId)?.members.map(m => m.id) ?? [])) throw new Error('A saved itemized bill does not match its split.');
    const expected = validateDraft(e, state.groups);
    if (canonicalJson(expected) !== canonicalJson(e.shares)) throw new Error('Saved expense shares do not match its amount.');
  }
  for (const group of state.groups) balances(state, group.id);
  validateRecurring(state);
  validatePreferences(state);
  return state;
}

export function simplifyBalances(state, groupId) {
  const nets = balances(state, groupId);
  if (nets.reduce((sum, member) => sum + BigInt(member.net), 0n) !== 0n) throw new Error('Group balances do not sum to zero. No payment plan can be shown.');
  const debtors = nets.filter(m => m.net < 0).map(m => ({ id: m.id, amount: -m.net })).sort((a,b) => b.amount - a.amount);
  const creditors = nets.filter(m => m.net > 0).map(m => ({ id: m.id, amount: m.net })).sort((a,b) => b.amount - a.amount);
  const payments = [];
  let debtor = 0, creditor = 0;
  // shortcut: deterministic matching uses at most n−1 payments, not a guaranteed global minimum.
  while (debtor < debtors.length && creditor < creditors.length) {
    const from = debtors[debtor], to = creditors[creditor];
    const amount = Math.min(from.amount, to.amount);
    payments.push({ fromId: from.id, toId: to.id, amount });
    from.amount -= amount; to.amount -= amount;
    if (from.amount === 0) debtor++;
    if (to.amount === 0) creditor++;
  }
  return payments;
}

function groupLabel(value){
  if(typeof value!=='string')throw Error('Enter a name in 1–60 characters.');
  const label=value.normalize('NFKC').replace(/\s+/gu,' ').trim();
  if(!label || label.length>60)throw Error('Enter a name in 1–60 characters.');
  return label;
}
function groupValue(requestId,name,memberNames){
  if(typeof requestId!=='string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(requestId))throw Error('Start a new group form and try again.');
  if(!Array.isArray(memberNames)||memberNames.length<2||memberNames.length>20)throw Error('Add 2–20 member names.');
  const names=memberNames.map(groupLabel);
  if(new Set(names.map(n=>n.toLowerCase())).size!==names.length)throw Error('Use a different full name for each member.');
  if(names.some(isReservedMemberName))throw Error('Use member names instead of I, me, you or everyone.');
  const members=names.map((name,index)=>({id:`member-${requestId}-${index}`,name}));
  return {id:`group-${requestId}`,name:groupLabel(name),type:'personal',icon:'home',color:'green',me:members[0].id,members};
}
function validateMemberGroup(group){
  if(!Number.isSafeInteger(group?.version)||group.version<1)throw Error('Invalid group version.');
  if(!Array.isArray(group.members)||group.members.length<2||group.members.length>20)throw Error('Add 2–20 member names.');
  const names=group.members.map(m=>groupLabel(m?.name));
  if(new Set(group.members.map(m=>memberNameForValidation(m).toLowerCase())).size!==names.length || new Set(group.members.map(m=>m.id)).size!==names.length)throw Error('Group members must be distinct.');
  if(names.some((name,i)=>name!==group.members[i].name))throw Error('Invalid saved member name.');
  if(group.members.some(m=>m.id!=='you'&&isReservedMemberName(m.name)))throw Error('Use full member names.');
}
function validateCustomGroup(group,schema=1){
  if(!group || typeof group.id!=='string'||!group.id.startsWith('group-')||!Array.isArray(group.members))throw Error('Saved group is invalid.');
  const expected=groupValue(group.id.slice(6),group.name,group.members.map(m=>m?.name));
  if(schema>=2){validateMemberGroup(group);expected.version=group.version;}
  if(canonicalJson(group)!==canonicalJson(expected))throw Error('Saved group members are invalid.');
}
export function commitGroup(state,{requestId,name,memberNames}){
  const group=groupValue(requestId,name,memberNames),existing=state.groups.find(g=>g.id===group.id);
  if(state.schema>=2)group.version=1;
  if(existing){if(canonicalJson(existing)===canonicalJson(group))return state;throw Error('This group request was already used. Start a new group.');}
  if(state.applied.includes(requestId)||state.expenses.some(e=>e.id===requestId))throw Error('This request was already used. Start a new group.');
  if(state.groups.length>=50)throw Error('This prototype supports up to 50 groups.');
  if(state.groups.some(g=>g.name.toLowerCase()===group.name.toLowerCase()))throw Error('A group with that name already exists.');
  if(!Number.isSafeInteger(state.revision+1))throw Error('Ledger revision limit reached. Export your data.');
  return {...state,revision:state.revision+1,groups:[...state.groups,group],applied:[...state.applied,requestId]};
}

export function commitMembers(state,{requestId,groupId,baseVersion,memberNames}){
  validateState(state);
  if(typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(requestId))throw Error('Start a new member preview.');
  if(state.applied.includes(requestId))return state;
  if(state.expenses.some(e=>e.id===requestId))throw Error('This request identifier is already used.');
  const group=state.groups.find(g=>g.id===groupId);
  if(!group || baseVersion!==(group.version ?? 1))throw Error('This group changed. Reopen the member preview.');
  if(!Array.isArray(memberNames)||!memberNames.length)throw Error('Add at least one new member.');
  const names=memberNames.map(groupLabel);
  if(new Set([...group.members.map(m=>memberNameForValidation(m)),...names].map(n=>n.toLowerCase())).size!==group.members.length+names.length)throw Error('That name is already in this group. Use distinct full names.');
  if(names.some(isReservedMemberName))throw Error('Use names instead of I, me, you or everyone.');
  if(group.members.length+names.length>20)throw Error('A group can have up to 20 members.');
  if(!Number.isSafeInteger(state.revision+1)||!Number.isSafeInteger(baseVersion+1))throw Error('Ledger version limit reached.');
  const prefix=group.id.startsWith('group-')?group.id.slice(6):group.id;
  const members=[...group.members,...names.map((name,index)=>({id:`member-${prefix}-${group.members.length+index}`,name}))];
  const next={...state,schema:Math.max(state.schema,2),revision:state.revision+1,applied:[...state.applied,requestId],groups:state.groups.map(g=>({...g,version:g.id===groupId?baseVersion+1:g.version ?? 1,...(g.id===groupId?{members}:{})}))};
  return validateState(next);
}
const memberNameForValidation = member => member.id==='you'?'Guest member':member.name;
