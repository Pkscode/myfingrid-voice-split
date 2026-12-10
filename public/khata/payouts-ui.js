import { money } from '../domain.js';
import { payeeFor, payoutMode } from './khata-domain.js';
import { amountWords, shortDate } from './khata-words.js';
import { approvalProblem, approvePayouts, cancelPayout, markProcessing, dueLines, queuePayouts, receivePayoutWebhook, addPayee, capLeft, MODE_LABELS, BATCH_MAX } from './payouts.js';
import { createPayoutRail, payoutEvent, registerBeneficiary, signEvent, OFFLINE_DEMO_SECRET } from './mock-rail.js';

// The Payouts screen (plan sections 6.5 and 7): the queue voice fills, one PIN approval for the lines you tick, the
// simulated bank run line by line, recent results, and the vendors' saved bank and UPI details. Nothing here listens
// to the microphone, so a spoken "approve" can never reach it.
// One approval step after the PIN form is sent. The demo khata approves here. A shop on a Voice Split account is
// approved on the server (plan B2′): after the device PIN, and with an email code from the last 5 minutes, which the
// server asks for (code 'reauth'). Returns 'code' when that code is needed next, null once approved.
export async function approveStep({ mode, value, chosen, pins, server = null, commit, state, now, newId }) {
  if (mode === 'code') { await server.confirmCode(value); await server.approve(chosen); return null; }
  await pins.verify(value);
  if (!server) { await commit(approvePayouts(state(), chosen, { now: now(), newId })); return null; }
  try { await server.approve(chosen); return null; }
  catch (error) { if (error.code !== 'reauth') throw error; await server.startCode(); return 'code'; }
}
const STATUS = { approved: 'Approved · sending', processing: 'At the bank (simulated)', processed: 'Paid', failed: 'Failed', cancelled: 'Cancelled', reversed: 'Reversed by the bank' };
const SETTLE_MS = 1200;

export function createPayoutsScreen({ doc, getStore, openDialog, pins, now = () => new Date(), newId = () => crypto.randomUUID(), commit, onChange, toast, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
  const $ = id => doc.getElementById(id);
  const rail = createPayoutRail();
  let busy = false, batch = null, chosen = null, pinMode = null, failNext = false;
  const skipped = new Set(); // lines the merchant unticked
  const state = () => getStore().state;
  const name = (s, id) => s.parties.find(p => p.id === id)?.displayName ?? 'Vendor';
  const element = (tag, text = '', className = '') => { const node = doc.createElement(tag); node.textContent = text; if (className) node.className = className; return node; };
  const button = (label, data, className = 'button') => { const b = element('button', label, className); b.type = 'button'; Object.assign(b.dataset, data); return b; };
  const status = message => { $('payoutsStatus').textContent = message; $('payoutsStatus').hidden = !message; };

  function open(options = {}) {
    const s = state();
    batch = options.batch ? dueLines(s, { roleTag: options.batch.roleTag }) : null;
    chosen = null; pinMode = null; status('');
    if (batch && !batch.length) status(options.batch.roleTag ? `No ${options.batch.roleTag} has dues waiting for a payout.` : 'No vendor has dues waiting for a payout.');
    render();
    if (!$('khataPayoutsDialog').open) openDialog($('khataPayoutsDialog'));
    void resume();
  }

  function render() {
    const s = state(), at = now(), pending = s.payouts.filter(p => p.status === 'pending_approval');
    // Home card.
    const total = pending.reduce((sum, p) => sum + p.amount, 0);
    $('khataPayoutsCount').textContent = pending.length ? `${pending.length} waiting · ${money(total)}` : 'Nothing waiting';
    if (!$('khataPayoutsDialog').open) return;
    // Batch from “saare … ko settle karo”: lines to queue, nothing saved until Queue.
    $('payoutsBatch').hidden = !batch?.length;
    if (batch?.length) {
      $('payoutsBatchLines').replaceChildren(...batch.map(line => {
        const row = element('li', '', 'khata-ledger-row'), info = element('div');
        info.append(element('strong', line.displayName), element('small', 'Dues not yet in a payout'));
        const amount = element('div', '', 'khata-ledger-amount'); amount.append(element('strong', money(line.amount)));
        row.append(info, amount);
        return row;
      }));
      $('queueBatch').textContent = `Queue ${batch.length === 1 ? 'this payout' : `these ${batch.length} payouts`} · ${money(batch.reduce((sum, l) => sum + l.amount, 0))}`;
      $('queueBatch').disabled = busy;
    }
    // Waiting for approval: tick the lines to approve together.
    const picked = chosen ?? pending.filter(p => !skipped.has(p.id) && !approvalProblem(s, p, at)).map(p => p.id).slice(0, BATCH_MAX);
    $('payoutsPending').replaceChildren(...(pending.length ? pending.map(p => {
      const problem = approvalProblem(s, p, at), payee = payeeFor(s, p.partyId);
      const row = element('li', '', 'khata-ledger-row payout-row'), info = element('div');
      const label = element('label', '', 'payout-pick'), box = doc.createElement('input');
      box.type = 'checkbox'; box.dataset.pick = p.id; box.checked = picked.includes(p.id); box.disabled = Boolean(problem) || busy || Boolean(pinMode);
      label.append(box, element('strong', `${name(s, p.partyId)} · ${money(p.amount)}`));
      const how = problem ?? `${payee.label} · ${MODE_LABELS[payoutMode(payee, p.amount)]}`;
      info.append(label, element('small', `${amountWords(p.amount)} · queued ${shortDate(p.requestedOn)}${p.source === 'voice' ? ' by voice' : ''}`), element('small', how, problem ? 'payout-problem' : ''));
      const actions = element('div', '', 'choices'); actions.append(button('Cancel payout', { cancel: p.id }, 'text-button'));
      info.append(actions);
      row.append(info);
      return row;
    }) : [element('li', 'Nothing is waiting for approval. Say “डिस्ट्रीब्यूटर को 25,000 सेटल करना है” to queue one.', 'list-note')]));
    const sum = picked.reduce((total, id) => total + s.payouts.find(p => p.id === id).amount, 0);
    $('approveSelected').hidden = !pending.length || Boolean(pinMode);
    // Staff on a shop (plan B3) never approve; the server refuses it too.
    const staff = getStore().role === 'staff';
    $('approveSelected').disabled = busy || !picked.length || staff;
    $('approveSelected').textContent = staff ? 'Only the shop owner approves payouts' : picked.length ? `Approve & send ${picked.length === 1 ? '1 payout' : `${picked.length} payouts`} · ${money(sum)}` : 'Tick a payout to approve';
    $('payoutsCap').textContent = `Daily payout limit left: ${money(capLeft(s, at))}. One approval covers up to ${BATCH_MAX} payouts.`;
    renderPin(s, picked, sum);
    // Recent results, newest first.
    const recent = s.payouts.filter(p => p.status !== 'pending_approval').slice(-8).reverse();
    $('payoutsDone').replaceChildren(...(recent.length ? recent.map(p => {
      const row = element('li', '', `khata-ledger-row${p.status === 'failed' || p.status === 'cancelled' ? ' void' : ''}`), info = element('div');
      const detail = p.status === 'processed' || p.status === 'reversed' ? `UTR ${p.utr.slice(0, 7)}… · ${MODE_LABELS[p.mode]} · ${p.payeeLabel}`
        : p.status === 'failed' ? `${p.failureReason}. Nothing changed in the khata.` : p.payeeLabel ? `${MODE_LABELS[p.mode]} · ${p.payeeLabel}` : '';
      info.append(element('strong', `${name(s, p.partyId)} · ${STATUS[p.status]}`), element('small', detail));
      const amount = element('div', '', 'khata-ledger-amount'); amount.append(element('strong', money(p.amount)));
      row.append(info, amount);
      return row;
    }) : [element('li', 'No payouts yet.', 'list-note')]));
    // Saved bank and UPI details.
    const vendors = s.parties.filter(p => p.kind !== 'customer');
    $('payeesList').replaceChildren(...vendors.map(v => {
      const payee = payeeFor(s, v.id), row = element('li', '', 'khata-ledger-row'), info = element('div');
      const ready = payee && Date.parse(payee.addedAt) + 24 * 3_600_000 > at.getTime() ? ' · in 24-hour wait' : '';
      info.append(element('strong', v.displayName), element('small', payee ? `${payee.label}${ready}` : 'No details saved'));
      row.append(info);
      return row;
    }));
    const select = $('payeeParty'), current = select.value;
    select.replaceChildren(...vendors.map(v => { const o = element('option', v.displayName); o.value = v.id; return o; }));
    if (vendors.some(v => v.id === current)) select.value = current;
    $('failNextPayout').checked = failNext;
  }
  const selected = () => [...$('payoutsPending').querySelectorAll('[data-pick]')].filter(box => box.checked && !box.disabled).map(box => box.dataset.pick);

  function renderPin(s, picked, sum) {
    $('pinForm').hidden = !pinMode;
    if (!pinMode) return;
    const setting = pinMode === 'set', code = pinMode === 'code';
    const names = (chosen ?? picked).map(id => name(s, s.payouts.find(p => p.id === id)?.partyId));
    $('pinPrompt').textContent = setting
      ? 'Set an app PIN (4–6 digits) for approving payouts. You will enter it for every approval. It stays on this device.'
      : code ? `PIN accepted. To approve ${money(sum)} (${amountWords(sum)}) to ${names.join(', ')}, enter the 6-digit code we just emailed you.`
        : `Approve ${money(sum)} (${amountWords(sum)}) to ${names.join(', ')}. Enter your app PIN.`;
    $('pinLabel').textContent = code ? 'Email code' : 'App PIN';
    $('pinInput').type = code ? 'text' : 'password'; $('pinInput').autocomplete = code ? 'one-time-code' : 'off';
    $('pinRepeatRow').hidden = !setting;
    $('pinSubmit').textContent = setting ? 'Set PIN' : 'Approve & send';
    $('pinSubmit').disabled = busy;
  }

  // Line by line: each approved payout goes to the rail (its id is the idempotency key), then its result is saved.
  // A failed line never stops the others. Also resumes lines left mid-way by a reload.
  async function resume() {
    if (busy) return;
    busy = true;
    try {
      for (const p of state().payouts.filter(x => x.status === 'approved')) {
        try {
          const payee = state().payees.find(x => x.id === p.payeeId);
          const sent = rail.createPayout({ payoutId: p.id, amount: p.amount, mode: p.mode, beneficiaryRef: payee.ref, fail: failNext });
          if (sent.created) failNext = false;
          await commit(markProcessing(p.id, sent.providerPayoutId));
        } catch (error) { toast(`${name(state(), p.partyId)}: ${error.message}`); }
        onChange();
      }
      const running = state().payouts.filter(x => x.status === 'processing');
      if (running.length) await wait(SETTLE_MS);
      for (const p of running) {
        try {
          // Asking the rail again with the same payout id returns the payout it already has.
          const record = rail.createPayout({ payoutId: p.id, amount: p.amount, mode: p.mode, beneficiaryRef: '' });
          const at = now(), event = payoutEvent({ payout: record, now: at });
          const signed = await signEvent(event, OFFLINE_DEMO_SECRET, Math.floor(at.getTime() / 1000));
          let result;
          for (let attempt = 0; attempt < 2; attempt++) {
            result = await receivePayoutWebhook(state(), signed.rawBody, signed.headers, { secret: OFFLINE_DEMO_SECRET, now: at });
            try { if (result.save) await commit(result.save); break; }
            catch (error) { if (error.code !== 'conflict' || attempt) throw error; }
          }
          const who = name(state(), p.partyId);
          const note = result.status === 'processed' ? `${who}: ${money(p.amount)} paid · UTR ${event.utr.slice(0, 7)}… (simulated). Ledger updated.`
            : result.status === 'failed' ? `${who}: payout failed at the bank (simulated). Nothing changed in the khata.` : '';
          if (note) { toast(note); status(note); }
        } catch (error) { toast(`${name(state(), p.partyId)}: ${error.message}`); }
        onChange();
      }
    } finally { busy = false; render(); }
  }

  async function save(request, done) {
    busy = true; render();
    try { await commit(request); done?.(); onChange(); return true; }
    catch (error) { status(error.message); return false; }
    finally { busy = false; render(); }
  }

  $('approveSelected').addEventListener('click', () => {
    chosen = selected();
    if (!chosen.length) return;
    pinMode = pins.isSet ? 'approve' : 'set';
    $('pinInput').value = ''; $('pinRepeat').value = '';
    status(''); render(); $('pinInput').focus();
  });
  $('pinCancel').addEventListener('click', () => { pinMode = null; chosen = null; $('pinInput').value = ''; $('pinRepeat').value = ''; status('Not approved. Nothing was sent.'); render(); });
  $('pinForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !pinMode) return;
    const pin = $('pinInput').value;
    busy = true; render();
    try {
      if (pinMode === 'set') {
        await pins.set(pin, $('pinRepeat').value);
        pinMode = 'approve'; $('pinInput').value = ''; $('pinRepeat').value = '';
        status('PIN set. Enter it once more to approve.');
        return;
      }
      const next = await approveStep({ mode: pinMode, value: pin, chosen, pins, server: getStore().serverApproval, commit, state, now, newId });
      $('pinInput').value = '';
      if (next === 'code') { pinMode = 'code'; status(''); return; }
      status(`Approved ${chosen.length === 1 ? '1 payout' : `${chosen.length} payouts`}. Sending to the bank (simulated)…`);
      pinMode = null; chosen = null; onChange();
    } catch (error) {
      // A wrong PIN keeps the form; anything else (locked, limit, details changed) closes it with the reason.
      $('pinInput').value = ''; status(error.message);
      if (!['pin', 'code'].includes(error.code)) { pinMode = null; chosen = null; }
    }
    finally { busy = false; render(); }
    void resume();
  });
  $('payoutsPending').addEventListener('change', event => {
    const id = event.target.dataset.pick;
    if (!id) return;
    if (event.target.checked) skipped.delete(id); else skipped.add(id);
    render();
  });
  $('payoutsPending').addEventListener('click', event => {
    const target = event.target.closest('[data-cancel]');
    if (target && !busy && !pinMode) void save(cancelPayout(target.dataset.cancel, now()), () => status('Payout cancelled. Nothing was sent.'));
  });
  $('queueBatch').addEventListener('click', () => {
    if (busy || !batch?.length) return;
    let request;
    try { request = queuePayouts(state(), batch, { now: now(), newId }); } catch (error) { status(error.message); return; }
    void save(request, () => { status(`${batch.length === 1 ? 'Payout' : `${batch.length} payouts`} queued. Tick them and approve with your PIN.`); batch = null; });
  });
  for (const radio of doc.querySelectorAll('input[name="payeeKind"]')) radio.addEventListener('change', () => {
    const bank = doc.querySelector('input[name="payeeKind"]:checked')?.value === 'bank';
    $('payeeBankRow').hidden = !bank; $('payeeUpiRow').hidden = bank;
  });
  $('payeeForm').addEventListener('submit', event => {
    event.preventDefault();
    if (busy) return;
    const kind = doc.querySelector('input[name="payeeKind"]:checked').value;
    let request;
    try {
      // The typed number goes only to the rail; the khata keeps the masked label and the rail's token.
      const beneficiary = registerBeneficiary({ kind, vpa: $('payeeVpa').value, account: $('payeeAccount').value, ifsc: $('payeeIfsc').value });
      request = addPayee(state(), $('payeeParty').value, beneficiary, { now: now(), newId });
    } catch (error) { status(error.message); return; }
    void save(request, () => { $('payeeVpa').value = ''; $('payeeAccount').value = ''; $('payeeIfsc').value = ''; status('Details saved. Payouts to them open after the 24-hour safety wait.'); });
  });
  $('failNextPayout').addEventListener('change', event => { failNext = event.target.checked; });
  $('closePayouts').addEventListener('click', () => $('khataPayoutsDialog').close());
  $('khataPayoutsDialog').addEventListener('close', () => { batch = null; chosen = null; pinMode = null; $('pinInput').value = ''; $('pinRepeat').value = ''; });

  return { open, render, resume, get isOpen() { return $('khataPayoutsDialog').open; } };
}
