import { money } from './domain.js';
import { parseMoney } from './numbers.js';
import { computeSplit, SplitError } from './split-engine.js';
import { memberName } from './language.js';

// The split editor (plan Phase 8): Equal | Exact | % | Shares, one row per member with a tick box and a value.
// Used by Edit details, the manual form and the multi-expense review. It builds the same {participants, method,
// split} that a spoken split builds and checks it with the same split engine, so an edited split saves exactly
// like a voice one. Pure functions first; the DOM part only reads and writes this state.
export const EDITOR_METHODS = [['equal', 'Equal'], ['exact', 'Exact'], ['percent', '%'], ['shares', 'Shares']];
const KEY = { exact: 'amount', percent: 'basisPoints', shares: 'weight' };
const rupees = paise => (paise / 100).toFixed(2).replace(/\.00$/u, '');
const percentText = bp => `${bp / 100}%`;

// Editor state from a draft or saved expense. `order` keeps the draft's participant order (spoken order decides
// rounding), so opening and saving unchanged gives back the same split. `fallback` is the method when none is set.
export function editorState(draft, members, fallback = 'equal') {
  const split = draft?.split, method = split?.method ?? (draft?.method === 'equal' ? 'equal' : draft?.method ? null : fallback);
  const entry = id => split?.entries.find(e => e.memberId === id);
  const text = e => !e || e.rest ? '' : method === 'exact' ? rupees(e.amount) : method === 'percent' ? String(e.basisPoints / 100) : String(e.weight);
  return {
    method, order: [...(draft?.participants ?? [])], tip: split?.extra ? rupees(split.extra) : '',
    rows: members.map(m => ({ memberId: m.id, on: Boolean(draft?.participants?.includes(m.id)), value: text(entry(m.id)), rest: Boolean(entry(m.id)?.rest) })),
  };
}
const ordered = state => {
  const at = id => { const i = state.order.indexOf(id); return i < 0 ? state.order.length + state.rows.findIndex(r => r.memberId === id) : i; };
  return state.rows.filter(r => r.on).sort((a, b) => at(a.memberId) - at(b.memberId));
};
// One typed value in the split's own unit; null when it is not a valid value.
function valueOf(method, text) {
  const value = String(text ?? '').trim();
  if (!value) return null;
  if (method === 'exact') { try { const paise = parseMoney(value); return paise > 0 ? paise : null; } catch { return null; } }
  if (method === 'percent') return /^\d{1,3}(?:\.\d{1,2})?$/u.test(value) && Number(value) > 0 ? Math.round(Number(value) * 100) : null;
  return /^\d{1,3}$/u.test(value) && Number(value) > 0 ? Number(value) : null;
}
const UNIT = { exact: 'an amount', percent: 'a percentage', shares: 'a number of shares' };

// The fields the editor sets on a draft, checked by the split engine. Errors say what to fix.
export function editorSplit(state, amount, paidById, names = {}) {
  if (!state.method) throw new SplitError('method', 'Choose how to split this expense.');
  const on = ordered(state), participants = on.map(r => r.memberId);
  if (!on.length) throw new SplitError('none', 'Tick at least one person to share this expense.');
  if (state.method === 'equal') return { participants, method: 'equal' };
  const key = KEY[state.method], restAllowed = state.method !== 'shares';
  const entries = on.map(r => {
    if (r.rest && restAllowed) return { memberId: r.memberId, rest: true };
    const value = valueOf(state.method, r.value);
    if (value === null) throw new SplitError('value', `Enter ${UNIT[state.method]} for ${names[r.memberId] ?? 'each ticked person'}${restAllowed ? ', or mark them as the rest' : ''}.`);
    return { memberId: r.memberId, [key]: value };
  });
  let extra = 0;
  if (state.method === 'exact' && String(state.tip ?? '').trim()) {
    extra = valueOf('exact', state.tip);
    if (extra === null) throw new SplitError('value', 'Enter the tip in rupees, or leave it empty.');
  }
  const split = { method: state.method, entries, ...(extra ? { extra } : {}) };
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new SplitError('invalid', 'Enter the total first.');
  computeSplit(amount, split, paidById);
  return { participants, method: state.method, split };
}

// The live line under the rows: what is left, over, or adds up.
export function editorFooter(state, amount) {
  const on = state.rows.filter(r => r.on);
  if (!state.method) return 'Choose Equal, Exact, % or Shares.';
  if (!on.length) return 'Tick who shares this expense.';
  if (state.method === 'equal') return amount > 0 ? `About ${money(Math.floor(amount / on.length))} each, ${on.length} ${on.length === 1 ? 'person' : 'people'}` : `Split equally, ${on.length} ${on.length === 1 ? 'person' : 'people'}`;
  const valued = on.filter(r => !(r.rest && state.method !== 'shares')).map(r => valueOf(state.method, r.value)).filter(v => v !== null);
  const fixed = valued.reduce((s, v) => s + v, 0), rest = state.method !== 'shares' && on.some(r => r.rest);
  if (state.method === 'shares') return `${fixed} share${fixed === 1 ? '' : 's'} in all`;
  if (state.method === 'percent') {
    if (fixed > 10_000) return `${percentText(fixed)}: over 100%`;
    if (rest) return fixed < 10_000 ? `${percentText(10_000 - fixed)} for the rest` : 'Nothing is left for the rest';
    return fixed === 10_000 ? '100% ✓' : `${percentText(fixed)} · ${percentText(10_000 - fixed)} left to assign`;
  }
  if (!(amount > 0)) return `${money(fixed)} assigned`;
  const tip = valueOf('exact', state.tip) ?? 0, left = amount - tip - fixed;
  if (left < 0) return `${money(-left)} over the total`;
  if (rest) return left > 0 ? `${money(left)} for the rest` : 'Nothing is left for the rest';
  return left === 0 ? 'Adds up ✓' : `${money(left)} left to assign`;
}

// “Split the rest equally”: ticked people without a value share what is left (one share each for Shares).
export function splitRest(state) {
  if (state.method === 'equal' || !state.method) return state;
  return { ...state, rows: state.rows.map(r => r.on && valueOf(state.method, r.value) === null && !r.rest ? (state.method === 'shares' ? { ...r, value: '1' } : { ...r, rest: true, value: '' }) : r) };
}

// ---- DOM. `prefix` keeps ids unique when several editors are on screen (batch review).
// `handles` maps a member id to the @username of the signed-in person linked to it (shown beside the name).
export function mountSplitEditor(container, { doc = document, members, prefix, getAmount = () => null, onInput = () => {}, handles = {} }) {
  let state = editorState(null, members);
  const el = (tag, className, text) => { const node = doc.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const names = Object.fromEntries(members.map(m => [m.id, memberName(m)]));
  const root = el('div', 'split-editor'), methods = el('div', 'split-methods'), rows = el('div', 'split-rows'), footer = el('p', 'split-footer');
  methods.setAttribute('role', 'radiogroup'); methods.setAttribute('aria-label', 'How to split');
  footer.setAttribute('aria-live', 'polite');
  const fill = el('button', 'text-button split-fill', 'Split the rest equally'); fill.type = 'button';
  const tipLabel = el('label', 'split-tip', 'Tip or extra (₹), shared in proportion'), tip = el('input');
  tip.inputMode = 'decimal'; tip.id = `${prefix}-tip`; tipLabel.htmlFor = tip.id; tipLabel.append(tip);
  const radios = EDITOR_METHODS.map(([value, label]) => {
    const option = el('label', 'split-method'), input = el('input');
    input.type = 'radio'; input.name = `${prefix}-method`; input.value = value;
    option.append(input, doc.createTextNode(label)); methods.append(option);
    return input;
  });
  const rowNodes = members.map(m => {
    const row = el('div', 'split-row'), who = el('label', 'split-who'), tick = el('input'), value = el('input', 'split-value'), restLabel = el('label', 'split-rest'), rest = el('input');
    tick.type = 'checkbox'; tick.value = m.id; tick.name = 'participants';
    who.append(tick, doc.createTextNode(names[m.id]));
    if (handles[m.id]) who.append(el('small', 'member-handle', handles[m.id]));
    value.inputMode = 'decimal'; value.autocomplete = 'off'; value.setAttribute('aria-label', `Value for ${names[m.id]}`);
    rest.type = 'checkbox'; rest.setAttribute('aria-label', `${names[m.id]} pays the rest`); restLabel.append(rest, doc.createTextNode('the rest'));
    row.append(who, value, restLabel); rows.append(row);
    return { id: m.id, tick, value, rest, restLabel };
  });
  root.append(methods, rows, footer, fill, tipLabel);
  container.replaceChildren(root);

  // The inputs are the source of truth; the state is read from them whenever it is needed.
  function read() {
    const checked = radios.find(r => r.checked);
    state = { ...state, method: checked ? checked.value : null, tip: tip.value,
      rows: rowNodes.map(n => ({ memberId: n.id, on: n.tick.checked, value: n.value.value, rest: n.rest.checked })) };
  }
  function paint() {
    const m = state.method, unit = m === 'exact' ? '₹' : m === 'percent' ? '%' : 'shares';
    for (const input of radios) input.checked = input.value === m;
    for (const [i, n] of rowNodes.entries()) {
      const r = state.rows[i];
      n.tick.checked = r.on; n.rest.checked = r.rest; if (n.value.value !== r.value) n.value.value = r.value; // same text: keep the caret
      n.value.hidden = !m || m === 'equal'; n.restLabel.hidden = !m || m === 'equal' || m === 'shares';
      n.value.placeholder = unit; n.value.disabled = !r.on || (r.rest && m !== 'shares');
      n.rest.disabled = !r.on;
    }
    if (tip.value !== state.tip) tip.value = state.tip;
    tipLabel.hidden = m !== 'exact';
    fill.hidden = !m || m === 'equal';
    footer.textContent = editorFooter(state, getAmount());
  }
  root.addEventListener('input', () => { read(); paint(); onInput(); });
  root.addEventListener('change', () => { read(); paint(); });
  fill.addEventListener('click', () => { read(); state = splitRest(state); paint(); onInput(); });
  paint();
  return {
    set(next) { state = structuredClone(next); paint(); },
    get() { read(); return structuredClone(state); },
    refresh() { read(); paint(); },
    read(amount, paidById) { read(); return editorSplit(state, amount, paidById, names); },
  };
}
