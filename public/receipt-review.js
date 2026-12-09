// The itemized bill review (receipt-split.js does the maths). People pick who was at the meal, who drinks and who is
// veg, add or correct lines, and see each person's total and whether it matches the printed bill. Nothing is saved
// here: "Check the split" hands an ordinary exact-split draft, with its item summary, to the usual preview, where
// Good to go saves it. Built with DOM nodes only, so names and item text never become markup.
import { planReceipt, toPaise, guessTag, chargeScope, CHARGE_TAG, MAX_ITEMS, ReceiptError } from './receipt-split.js';

const TAG_LABELS = { ALCOHOL: '🍷 Drink (alcohol)', NON_VEG: '🍗 Non-veg', VEG: '🥗 Veg or shared', [CHARGE_TAG]: '🧾 Tax or charge' };
const SCOPE_LABELS = { ALCOHOL: 'On drinks', FOOD: 'On food', ALL: 'On everything' };

export function createReceiptReview({ doc = document, money, today, memberName = member => member.name, onReview }) {
  const $ = id => doc.getElementById(id);
  const node = (tag, text = '', className = '') => { const el = doc.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  let model = null, lineCount = 0;

  function fresh(group) {
    return {
      groupId: group.id, group, lines: [], acceptGap: false, open: new Set(),
      people: group.members.map(member => member.id),
      // Defaults until S3 saves preferences: nobody drinks, everyone eats non-veg. A drink with no drinkers asks.
      preferences: Object.fromEntries(group.members.map(member => [member.id, { alcohol: false, diet: 'nonveg' }])),
    };
  }
  const nameOf = id => memberName(model.group.members.find(member => member.id === id) ?? { name: id });
  function plan() {
    const items = model.lines.filter(line => line.tag !== CHARGE_TAG).map(({ id, name, amount, tag, people }) => ({ id, name, amount, tag, ...(people ? { people } : {}) }));
    const charges = model.lines.filter(line => line.tag === CHARGE_TAG).map(({ id, name, amount, scope }) => ({ id, name, amount, scope }));
    const printed = $('receiptTotal').value.trim() ? toPaise($('receiptTotal').value) : null;
    return planReceipt({ items, charges, people: model.group.members.map(m => m.id).filter(id => model.people.includes(id)), preferences: model.preferences, printedTotal: printed, acceptGap: model.acceptGap, payerId: $('receiptPayer').value || null });
  }

  function toggle(label, pressed, onClick, title) {
    const button = node('button', label, 'chip');
    button.type = 'button'; button.setAttribute('aria-pressed', String(pressed)); if (title) button.setAttribute('aria-label', title);
    button.onclick = onClick; return button;
  }
  function renderPeople() {
    $('receiptPeople').replaceChildren(node('legend', 'At this meal'), ...model.group.members.map(member => {
      const row = node('div', '', 'receipt-person'), here = model.people.includes(member.id), pref = model.preferences[member.id];
      const label = node('label', '', 'receipt-here'), box = node('input');
      box.type = 'checkbox'; box.checked = here;
      box.onchange = () => { model.people = box.checked ? [...model.people, member.id] : model.people.filter(id => id !== member.id); update(); };
      label.append(box, node('span', memberName(member)));
      row.append(label,
        toggle(pref.alcohol ? '🍷 Drinks' : '🍷 No drinks', pref.alcohol, () => { pref.alcohol = !pref.alcohol; update(); }, `${memberName(member)} ${pref.alcohol ? 'drinks' : 'doesn’t drink'}. Tap to change.`),
        toggle(pref.diet === 'veg' ? '🥗 Veg' : '🍗 Non-veg', pref.diet === 'veg', () => { pref.diet = pref.diet === 'veg' ? 'nonveg' : 'veg'; update(); }, `${memberName(member)} eats ${pref.diet === 'veg' ? 'veg only' : 'non-veg'}. Tap to change.`));
      for (const button of row.querySelectorAll('button')) button.disabled = !here;
      return row;
    }));
  }
  function select(options, value, label, onChange) {
    const el = node('select'); el.setAttribute('aria-label', label);
    for (const [key, text] of Object.entries(options)) { const option = node('option', text); option.value = key; el.append(option); }
    el.value = value; el.onchange = () => onChange(el.value); return el;
  }
  function renderLines(result) {
    const decided = new Map(result.items.map(item => [item.id, item])), asking = new Set(result.questions.map(q => q.id));
    $('receiptItems').replaceChildren(...model.lines.map(line => {
      const li = node('li', '', 'receipt-line' + (asking.has(line.id) ? ' asking' : '')), head = node('div', '', 'receipt-line-head');
      const remove = node('button', '×', 'icon-button small'); remove.type = 'button'; remove.setAttribute('aria-label', `Remove ${line.name}`);
      remove.onclick = () => { model.lines = model.lines.filter(other => other !== line); model.open.delete(line.id); update(); };
      head.append(node('strong', line.name), node('span', money(line.amount), 'receipt-amount'), remove);
      const controls = node('div', '', 'receipt-line-controls');
      controls.append(select(TAG_LABELS, line.tag, `Type of ${line.name}`, tag => { line.tag = tag; if (tag === CHARGE_TAG) { line.scope = chargeScope(line.name); delete line.people; } update(); }));
      if (line.tag === CHARGE_TAG) {
        controls.append(select(SCOPE_LABELS, line.scope, `What ${line.name} applies to`, scope => { line.scope = scope; update(); }));
        li.append(head, controls, node('small', 'Shared by what each person had in this part of the bill.', 'field-hint'));
        return li;
      }
      const item = decided.get(line.id), who = item?.people ?? [];
      const pick = node('button', asking.has(line.id) ? 'Who had this?' : `For ${who.map(nameOf).join(', ')}${item?.auto ? ' · auto' : ''}`, 'text-button');
      pick.type = 'button'; pick.setAttribute('aria-expanded', String(model.open.has(line.id) || asking.has(line.id)));
      pick.onclick = () => { model.open.has(line.id) ? model.open.delete(line.id) : model.open.add(line.id); update(); };
      controls.append(pick); li.append(head, controls);
      if (model.open.has(line.id) || asking.has(line.id)) {
        const box = node('fieldset', '', 'receipt-who'); box.append(node('legend', `Who had ${line.name}?`));
        for (const id of model.people) {
          const label = node('label'), check = node('input'); check.type = 'checkbox'; check.checked = who.includes(id);
          check.onchange = () => { const now = new Set(line.people ?? who); check.checked ? now.add(id) : now.delete(id); line.people = model.people.filter(other => now.has(other)); if (!line.people.length) line.people = undefined; update(); };
          label.append(check, node('span', nameOf(id))); box.append(label);
        }
        if (line.people) { const reset = node('button', 'Use the drinks and veg settings', 'text-button'); reset.type = 'button'; reset.onclick = () => { delete line.people; update(); }; box.append(reset); }
        li.append(box);
      }
      return li;
    }));
    $('receiptEmpty').hidden = model.lines.length > 0;
  }
  function renderSummary(result) {
    const lines = [];
    if (result.shares) {
      const list = node('div', '', 'receipt-totals');
      for (const share of result.shares) if (share.amount) { const row = node('div', '', 'share-row'); row.append(node('span', nameOf(share.memberId)), node('strong', money(share.amount))); list.append(row); }
      lines.push(list);
    }
    const parts = `Items ${money(result.itemsTotal)} + taxes and charges ${money(result.chargesTotal)} = ${money(result.computed)}`;
    lines.push(node('p', parts, 'field-hint'));
    const printed = $('receiptTotal').value.trim();
    $('receiptGap').hidden = true;
    if (printed && toPaise(printed) === null) lines.push(node('p', 'Enter the bill total like 1,702 or 1702.50.', 'receipt-off'));
    else if (printed && !result.gap) lines.push(node('p', `${money(result.computed)} = bill ${money(result.total)} ✓`, 'receipt-match'));
    else if (printed) {
      lines.push(model.acceptGap
        ? node('p', `${money(result.computed)} ${result.gap > 0 ? '+' : '−'} ${money(Math.abs(result.gap))} ${result.gap > 0 ? 'round-off' : 'discount'} = bill ${money(result.total)} ✓`, 'receipt-match')
        : node('p', `The lines add up to ${money(result.computed)}, but the bill says ${money(result.total)} (${result.gap > 0 ? 'short by' : 'over by'} ${money(Math.abs(result.gap))}). Fix a line, or accept the difference.`, 'receipt-off'));
      $('receiptGap').hidden = false; $('receiptAcceptGap').checked = model.acceptGap;
      $('receiptGapLabel').textContent = `Spread ${money(Math.abs(result.gap))} as ${result.gap > 0 ? 'a round-off' : 'a discount'}, by what each person had`;
    }
    if (result.questions.length) lines.push(node('p', `Choose who had ${result.questions.map(q => q.name).join(', ')}.`, 'receipt-off'));
    $('receiptSummary').replaceChildren(...lines);
  }
  function update() {
    $('receiptError').textContent = '';
    renderPeople();
    let result;
    try { result = plan(); } catch (error) {
      if (!(error instanceof ReceiptError)) throw error;
      $('receiptError').textContent = error.message; renderLines({ items: [], questions: [] }); $('receiptReview').disabled = true; return null;
    }
    renderLines(result); renderSummary(result);
    $('receiptReview').disabled = !result.draft || !$('receiptPayer').value;
    $('receiptReviewHint').textContent = !model.lines.length ? 'Add the bill’s lines to see each person’s share.' : !$('receiptPayer').value ? 'Choose who paid the bill.' : result.questions.length ? 'Answer “Who had this?” first.' : result.gap && !model.acceptGap ? 'The lines must match the bill total.' : '';
    return result;
  }

  function addLine(name, amount, tag) {
    if (model.lines.length >= MAX_ITEMS + 20) throw new ReceiptError('too-many', 'This bill has too many lines.');
    const line = { id: `line-${++lineCount}`, name, amount, tag };
    if (tag === CHARGE_TAG) line.scope = chargeScope(name);
    model.lines.push(line);
  }
  $('receiptAddForm').onsubmit = event => {
    event.preventDefault();
    const name = $('receiptItemName').value.trim().replace(/\s+/g, ' '), amount = toPaise($('receiptItemAmount').value);
    if (!name || name.length > 60) { $('receiptError').textContent = 'Name the line in 1–60 characters.'; $('receiptItemName').focus(); return; }
    if (!amount || amount <= 0) { $('receiptError').textContent = 'Enter the line’s amount, like 450 or 99.50.'; $('receiptItemAmount').focus(); return; }
    try { addLine(name, amount, $('receiptItemTag').value || guessTag(name)); } catch (error) { $('receiptError').textContent = error.message; return; }
    $('receiptItemName').value = ''; $('receiptItemAmount').value = ''; $('receiptItemTag').value = '';
    update(); $('receiptItemName').focus();
  };
  $('receiptTotal').oninput = () => { model.acceptGap = false; update(); };
  $('receiptPayer').onchange = () => { model.payerId = $('receiptPayer').value || null; update(); };
  $('receiptAcceptGap').onchange = () => { model.acceptGap = $('receiptAcceptGap').checked; update(); };
  $('receiptForm').onsubmit = event => {
    event.preventDefault();
    const result = update(), description = $('receiptName').value.trim() || 'Bill', date = $('receiptDate').value || today();
    if (!result?.draft || !$('receiptPayer').value) return;
    $('receiptDialog').close();
    onReview({ groupId: model.groupId, description, date, paidById: $('receiptPayer').value, method: 'exact', ...result.draft }, event);
  };
  $('closeReceipt').onclick = () => $('receiptDialog').close();

  return {
    // The bill stays in memory while this page is open, so closing the preview and coming back keeps it.
    open(group, event, show) {
      if (!model || model.groupId !== group.id) { model = fresh(group); $('receiptName').value = ''; $('receiptTotal').value = ''; $('receiptDate').value = today(); }
      else model.group = group;
      $('receiptPayer').replaceChildren(Object.assign(node('option', 'Choose who paid'), { value: '' }), ...group.members.map(member => Object.assign(node('option', memberName(member)), { value: member.id })));
      $('receiptPayer').value = model.payerId ?? '';
      $('receiptGroup').textContent = group.name;
      update(); show($('receiptDialog'), event); $(model.lines.length ? 'receiptReview' : 'receiptItemName').focus();
    },
    clear() { model = null; },
    get model() { return model; },
  };
}
