import { amountsIn, parseMoney } from './numbers.js';
import { memberName } from './language.js';

// Which words gave which field (plan section 3): amounts and percentages, the payer, other people, “the rest”
// and what it was for. Display only; it never changes the draft. Returns the text in order as
// [{text, role}] pieces, role null for plain words.
export const WORD_ROLES = { amount: 'amount', payer: 'paid', person: 'person', rest: 'the rest', what: 'for' };
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const word = s => new RegExp(`(?<![\\p{L}\\p{N}])${s}(?![\\p{L}\\p{N}])`, 'giu');

export function wordRoles(text, draft, group) {
  const marks = [];
  const add = (start, end, role) => { if (end > start && !marks.some(([a, b]) => start < b && a < end)) marks.push([start, end, role]); };
  const find = (pattern, role) => { for (const m of String(text).matchAll(pattern)) add(m.index, m.index + m[0].length, role); };
  // Percentages and share counts first, so “40%” is one piece; then rupee amounts as the app read them.
  find(/(?<![\p{L}\p{N}])\d{1,3}(?:\.\d{1,2})?\s*(?:%|percent(?!\p{L})|per\s*cent(?!\p{L})|pratishat(?!\p{L}))/giu, 'amount');
  find(/(?<![\p{L}\p{N}])\d{1,3}\s+(?:shares?|parts?|hisse|hissa)(?!\p{L})/giu, 'amount');
  let amounts = [];
  try { amounts = amountsIn(text); } catch { /* No amounts to mark. */ }
  for (const a of amounts) {
    const at = text.slice(a.index, a.index + a.raw.length) === a.raw ? a.index : text.indexOf(a.raw);
    if (at >= 0) add(at, at + a.raw.length, 'amount');
  }
  // A person's own amount (“Amit owes 500”) has no rupee cue: mark numbers that are the total or someone's part.
  const values = new Set([draft?.amount, draft?._base, ...(draft?.split?.method === 'exact' ? draft.split.entries.map(e => e.amount) : [])].filter(Number.isSafeInteger));
  for (const m of String(text).matchAll(/(?<![\p{L}\p{N}.,])\d(?:[\d,]*\d)?(?:\.\d{1,2})?(?![\p{L}\p{N}])/gu)) {
    let paise = null;
    try { paise = parseMoney(m[0]); } catch { /* Not a rupee amount. */ }
    if (values.has(paise)) add(m.index, m.index + m[0].length, 'amount');
  }
  find(word('(?:the\\s+)?(?:rest|remaining|remainder|baaki|baki|bacha\\s+hua)'), 'rest');
  // People: full names before first names, so “Rahul Sharma” is one piece. I/me/maine is the person adding it.
  const people = (group?.members ?? []).flatMap(m => {
    const name = memberName(m), first = name.split(/\s+/u)[0];
    return [[name, m.id], ...(first !== name ? [[first, m.id]] : [])];
  });
  if (draft?.actorId) for (const self of ['maine', 'mene', 'मैंने', 'me', 'I', 'my', 'mera', 'mujhe']) people.push([self, draft.actorId]);
  for (const [name, id] of people.sort((a, b) => b[0].length - a[0].length)) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, /^(?:I|me|my)$/u.test(name) ? 'gu' : 'giu');
    find(pattern, id === draft?.paidById ? 'payer' : 'person');
  }
  if (draft?.description?.trim()) find(word(escape(draft.description.trim())), 'what');
  marks.sort((a, b) => a[0] - b[0]);
  const pieces = [];
  let at = 0;
  for (const [start, end, role] of marks) {
    if (start > at) pieces.push({ text: text.slice(at, start), role: null });
    pieces.push({ text: text.slice(start, end), role });
    at = end;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), role: null });
  return pieces;
}
