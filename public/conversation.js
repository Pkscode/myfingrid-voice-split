import { amountIn, parseMoney } from './numbers.js';
import { today, validateDraft, money, balances } from './domain.js';
export const isConfirm = text => /^(?:yes|yes please|confirm|confirm expense|save|save expense|save changes|that is right|that's right)[.!]?$/i.test(text.trim());
export const isCancel = text => /^(?:cancel|never mind|nevermind|discard|stop)[.!]?$/i.test(text.trim());
const clean = text => text.toLowerCase().replace(/[.!?]/g, '').replace(/\s+/g, ' ').trim();
export function matchMember(name, group) {
  const value = clean(name).replace(/^(?:by|between) /, '');
  if (/^(?:i|me|myself|you)$/.test(value)) return group.members.filter(m => m.id === group.me);
  const exact = group.members.filter(m => clean(m.name) === value);
  return exact.length ? exact : group.members.filter(m => clean(m.name).split(' ').includes(value));
}
export function namedGroup(text, groups) {
  const found = groups.filter(g => clean(text).includes(clean(g.name)));
  return found.length === 1 ? found[0] : null;
}
function participantNames(text) {
  const match = text.match(/\b(?:between|among|with|participants(?: are| to)?)\s+(.+?)(?:\s+(?:equally|evenly|in the|in |for |on )|[.!?]|$)/i);
  if (!match) return /\b(?:everyone|everybody|all of us|all members)\b/i.test(text) ? ['everyone'] : null;
  return match[1].replace(/\s+(?:and )?(?:me too)$/, ', me').split(/\s*(?:,|&|\band\b)\s*/i).map(s => s.trim()).filter(Boolean);
}
function parseFields(text, draft) {
  const next = { ...draft };
  if (/\b(?:percent|percentage|shares|unequally|unequal|exact split|half|third|quarter)\b|\d\s*%/i.test(text)) throw new Error('This prototype supports equal splits. Choose equally, or cancel this entry.');
  const amount = amountIn(text);
  if (amount !== null) next.amount = amount;
  const description = text.match(/\b(?:for|description to|description is|description|called)\s+(.+?)(?=\s*(?:[.!?]|\bsplit\b|\bbetween\b|\bamong\b|\bpaid by\b|\bin (?:the )?(?:flatmates|goa weekend|studio partners)\b)|$)/i)?.[1]?.trim();
  if (description) next.description = description;
  const payer = text.match(/\bpaid by\s+(.+?)(?=\s*(?:[,.!?]|\bsplit\b|\bbetween\b|\bfor\b)|$)/i)?.[1]
    || text.match(/\bpayer(?: to| is)?\s+(.+?)(?=[.!?]|$)/i)?.[1]
    || text.match(/^(?:add\s+)?(.+?)\s+(?:paid|spent)\b/i)?.[1];
  if (payer) { next._payer = payer.trim(); next.paidById = null; }
  const names = participantNames(text);
  if (names) { next._names = names; next.participants = null; }
  if (/\b(?:equally|equal|evenly)\b/i.test(text)) next.method = 'equal';
  if (/\b(?:yesterday|tomorrow|last week)\b/i.test(text)) throw new Error('Please choose the expense date in the review form. Relative dates are not supported by voice yet.');
  return next;
}
function question(draft, field, prompt, choices = []) { return { draft, field, prompt, choices, ready: false }; }
export function advance(draft, groups) {
  const group = groups.find(g => g.id === draft.groupId);
  if (!group) return question(draft, 'group', 'Which group is this for?', groups.map(g => ({ label: g.name, value: g.id })));
  if (!draft.amount) return question(draft, 'amount', 'How much was the total, in rupees?');
  if (!draft.description?.trim()) return question(draft, 'description', 'What was the expense for?');
  if (!draft.paidById) {
    const candidates = draft._payer ? matchMember(draft._payer, group) : [];
    if (candidates.length === 1) draft = { ...draft, paidById: candidates[0].id };
    else return question(draft, 'payer', candidates.length > 1 ? `Which ${draft._payer} paid?` : draft._payer ? `“${draft._payer}” is not a member of ${group.name}. Who paid?` : 'Who paid?', (candidates.length ? candidates : group.members).map(m => ({ label: m.name, value: m.id })));
  }
  if (!draft.participants) {
    if (!draft._names?.length) return question(draft, 'participants', 'Who should share this expense? Say their names, or say everyone.', [{ label: 'Everyone in this group', value: 'everyone' }]);
    if (draft._names.length === 1 && /^(?:everyone|everybody|all of us|all members)$/i.test(draft._names[0])) draft = { ...draft, participants: group.members.map(m => m.id) };
    else {
      const participants = [];
      for (let i = 0; i < draft._names.length; i++) {
        const name = draft._names[i];
        const candidates = matchMember(name, group);
        if (candidates.length !== 1) return { ...question(draft, 'member', candidates.length > 1 ? `Did you mean ${candidates.map(m => m.name).join(' or ')}?` : `“${name}” is not a member of ${group.name}. Who did you mean?`, (candidates.length ? candidates : group.members).map(m => ({ label: m.name, value: m.id }))), nameIndex: i };
        if (participants.includes(candidates[0].id)) return question({ ...draft, _names: null }, 'participants', 'A person was included twice. Please name each participant once.');
        participants.push(candidates[0].id);
      }
      draft = { ...draft, participants };
    }
  }
  if (!draft.method) return question(draft, 'method', 'Should I split this equally?', [{ label: 'Split equally', value: 'equally' }]);
  try { validateDraft(draft, groups); }
  catch (error) { return { ...question(draft, 'repair', error.message), error: true }; }
  return { draft, field: null, choices: [], ready: true, prompt: 'Review the shares. Say “confirm” to save, “cancel” to discard, or tell me what to change.' };
}
export function begin(text, groupId, groups, requestId, expense = null) {
  const group = namedGroup(text, groups);
  const draft = expense ? {
    ...expense, participants: [...expense.participants], requestId, editId: expense.id, baseVersion: expense.version, method: 'equal',
  } : { groupId: group?.id || groupId, requestId, description: '', amount: null, paidById: null, participants: null, date: today(), method: null };
  if (expense && group && group.id !== expense.groupId) return { ...question(draft, 'correction', 'A correction stays in the original group. What would you like to change?'), error: true };
  if (expense && !text.trim()) return question(draft, 'correction', 'What would you like to change? Try “change the amount to fifteen hundred”.');
  try { return advance(parseFields(text, draft), groups); }
  catch (error) { return { ...question(draft, expense ? 'correction' : 'repair', error.message), error: true }; }
}
export function answer(session, text, groups) {
  let draft = { ...session.draft };
  const group = groups.find(g => g.id === draft.groupId);
  const field = session.field;
  try {
    if (field === 'group') {
      const selected = groups.find(g => g.id === text || clean(g.name) === clean(text));
      if (!selected) return { ...session, prompt: 'Please choose one of the sample groups.', error: true };
      draft.groupId = selected.id;
    } else if (field === 'amount') draft.amount = amountIn(text) ?? parseMoney(text);
    else if (field === 'description') draft.description = text.trim();
    else if (field === 'payer' || field === 'member') {
      const selected = group.members.find(m => m.id === text);
      const matches = selected ? [selected] : matchMember(text, group);
      if (matches.length !== 1) return { ...session, prompt: 'Please choose or say one full name from the choices.', error: true };
      if (field === 'payer') draft.paidById = matches[0].id;
      else { draft._names = [...draft._names]; draft._names[session.nameIndex] = matches[0].name; }
    } else if (field === 'participants') { draft._names = participantNames(text) || text.split(/\s*(?:,|&|\band\b)\s*/i); draft.participants = null; }
    else if (field === 'method') {
      if (!/^(?:yes|yes please|equally|equal|split equally|evenly)[.!]?$/i.test(text.trim())) return { ...session, prompt: 'Only equal splits are supported. Say “equally”, or “cancel”.', error: true };
      draft.method = 'equal';
    } else {
      const updated = parseFields(text, draft);
      if (JSON.stringify(updated) === JSON.stringify(draft)) return { ...session, prompt: 'Try “change the amount to 1500”, “payer to Priya”, or “split equally between Priya and me”. You can also edit the review form.', error: true };
      draft = updated;
    }
    return advance(draft, groups);
  } catch (error) { return { ...session, prompt: error.message, error: true }; }
}
export function previewText(draft, groups) {
  const group = groups.find(g => g.id === draft.groupId);
  const shares = validateDraft(draft, groups);
  const name = id => group.members.find(m => m.id === id).name;
  return `I heard ${money(draft.amount)} for ${draft.description}, paid by ${name(draft.paidById)}, in ${group.name}. ${shares.map(s => `${name(s.memberId)}: ${money(s.amount)}`).join('. ')}. Is that right?`;
}
export function balanceText(state, groupId) {
  const rows = balances(state, groupId);
  const group = state.groups.find(g => g.id === groupId);
  const mine = rows.find(m => m.id === group.me);
  const intro = mine.net > 0 ? `You are owed ${money(mine.net)}` : mine.net < 0 ? `You owe ${money(-mine.net)}` : 'You are all settled up';
  return `${intro} in ${group.name}. ${rows.filter(m => m.id !== group.me).map(m => m.net === 0 ? `${m.name} is settled up` : `${m.name} ${m.net > 0 ? 'is owed' : 'owes'} ${money(Math.abs(m.net))}`).join('. ')}. These are net group balances; no money has been transferred.`;
}
