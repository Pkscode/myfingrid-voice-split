import { money } from '../domain.js';
import { LocalKhataStore, KHATA_KEY } from '../khata/khata-store.js';
import { requestStatus, receiveWebhook } from '../khata/reconcile.js';
import { simulateEvent, signEvent, OFFLINE_DEMO_SECRET } from '../khata/mock-rail.js';
import { amountWords } from '../khata/khata-words.js';

// The mock checkout page a pay link opens (plan section 7.1). Until the server-backed khata (Phase 9) it works in the
// browser that created the link: “Pay (simulated)” sends a signed event through the same reconciliation as the demo console.
const $ = id => document.getElementById(id);
const storage = { getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value), removeItem: key => localStorage.removeItem(key) };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const token = new URLSearchParams(location.search).get('t') ?? '';
const store = new LocalKhataStore(storage);
store.load();

function show() {
  const request = store.state.paymentRequests.find(r => r.token === token);
  if (!request) {
    $('payStatus').textContent = 'This simulated pay link works only in the browser that created it, until the server-backed khata arrives. Nothing was paid.';
    $('payButton').hidden = true;
    return null;
  }
  const party = store.state.parties.find(p => p.id === request.partyId), status = requestStatus(store.state, request, today());
  $('payMerchant').textContent = store.state.merchant.name;
  $('payParty').textContent = `For ${party.displayName} · reference ${request.referenceId}`;
  $('payAmount').textContent = money(status.due);
  $('payWords').textContent = status.due ? `· ${amountWords(status.due)}` : '';
  const live = status.status === 'open' || status.status === 'partially_paid';
  $('payStatus').textContent = live ? 'Ready to pay.' : { paid: 'Already paid in full.', cleared: 'Nothing is due on this link.', expired: 'This link expired.' }[status.status];
  $('payButton').hidden = !live;
  $('payButton').textContent = `Pay ${money(status.due)} (simulated)`;
  return { request, status };
}

$('payButton').addEventListener('click', async () => {
  const current = show();
  if (!current) return;
  $('payButton').disabled = true;
  try {
    const now = new Date();
    const event = simulateEvent({ preset: 'full', referenceId: current.request.referenceId, due: current.status.due, now });
    const signed = await signEvent(event, OFFLINE_DEMO_SECRET, Math.floor(now.getTime() / 1000));
    const pay = async () => {
      const result = await receiveWebhook(store.state, signed.rawBody, signed.headers, { secret: OFFLINE_DEMO_SECRET, now });
      if (result.save) store.commit(result.save);
    };
    await (navigator.locks ? navigator.locks.request(KHATA_KEY, pay) : pay());
    show();
    $('payStatus').textContent = `Paid ${money(event.amountPaise)} (simulated) · UTR ${event.utr.slice(0, 7)}…`;
  } catch (error) { $('payStatus').textContent = `Not paid: ${error.message}`; }
  finally { $('payButton').disabled = false; }
});
show();
