import { money } from '../domain.js';
import { DEMO_GSTIN, gstSummary, gstinProblem, gstinState, normalGstin } from './gst.js';

// GST settings and this month's GST totals (plan section 5.5). Turning GST on saves the merchant's GSTIN after an
// offline format, state-code and checksum test. Turning it off keeps the tax on entries already saved.
export function createGstScreen({ doc, getStore, openDialog, today, commit, onChange, newId = () => crypto.randomUUID() }) {
  const $ = id => doc.getElementById(id);
  const dialog = $('khataGstDialog');
  const status = message => { $('gstStatus').textContent = message; $('gstStatus').hidden = !message; };

  function render() {
    const state = getStore().state, gstin = state.merchant.gstin;
    $('khataGstState').textContent = gstin ? 'On' : 'Off';
    if (!dialog.open) return;
    $('gstForm').hidden = Boolean(gstin); $('gstOn').hidden = !gstin;
    $('useDemoGstin').hidden = !state.merchant.isDemo;
    $('gstOnText').textContent = gstin ? `GST is on for ${gstin} (${gstinState(gstin)}). Entries that mention GST record their tax.` : '';
    const day = today(), s = gstSummary(state.entries, `${day.slice(0, 8)}01`, day);
    const parts = t => `${money(t.cgst + t.sgst + t.igst)} · CGST ${money(t.cgst)} · SGST ${money(t.sgst)} · IGST ${money(t.igst)}`;
    const line = (t, what) => t.count ? `${t.count} ${what} · taxable ${money(t.taxable)}` : 'None yet';
    const rows = [['Sales on udhaar', line(s.sales, s.sales.count === 1 ? 'entry' : 'entries')], ['GST on sales', s.sales.count ? parts(s.sales) : '—'],
      ['Purchases and expenses', line(s.purchases, s.purchases.count === 1 ? 'entry' : 'entries')], ['GST on purchases', s.purchases.count ? parts(s.purchases) : '—']];
    $('gstSummary').replaceChildren(...rows.flatMap(([label, value]) => {
      const dt = doc.createElement('dt'), dd = doc.createElement('dd');
      dt.textContent = label; dd.textContent = value;
      return [dt, dd];
    }));
  }
  function open(event) {
    status(''); $('gstinError').textContent = '';
    if (!dialog.open) openDialog(dialog, event);
    render();
  }
  async function save(gstin) {
    try { await commit({ requestId: `gst-${newId()}`, merchant: { gstin } }); }
    catch (error) { status(error?.message ?? 'Not saved. Try again.'); return false; }
    onChange(); render();
    return true;
  }

  $('openGst').addEventListener('click', event => open(event));
  $('closeGst').addEventListener('click', () => dialog.close());
  $('useDemoGstin').addEventListener('click', () => { $('gstinInput').value = DEMO_GSTIN; $('gstinError').textContent = ''; });
  $('gstForm').addEventListener('submit', async event => {
    event.preventDefault();
    const gstin = normalGstin($('gstinInput').value), problem = gstinProblem(gstin);
    $('gstinError').textContent = problem ?? '';
    if (problem) { $('gstinInput').focus(); return; }
    if (await save(gstin)) { $('gstinInput').value = ''; status('GST is on. Say “plus 18% GST” or “GST milake” in an entry.'); }
  });
  $('gstOff').addEventListener('click', async () => { if (await save(null)) status('GST is off. Entries already saved keep their GST.'); });
  return { open, render };
}
