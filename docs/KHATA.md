# Business Khata: ledger rules

How the Business mode ledger calculates. The code is in `public/khata/`; the design is section 5 of [ENGINEERING_PLAN.md](ENGINEERING_PLAN.md). Phase 3 built the engine and the Khata home screen. Voice entries arrive in Phase 4.

## Who owes whom

- Every customer or vendor (a "party") has one balance, in integer paise.
- **Above zero:** they owe the shop. It is counted under **Lena hai**.
- **Below zero:** the shop owes them. It is counted under **Dena hai**.
- The balance is always the sum of the effects of that party's entries. Every load checks this again.

| Entry | Effect on the party's balance | Starting status |
|---|---|---|
| `credit_sale` (udhaar given) | + amount | open |
| `payment_received` (jama) | − amount | posted |
| `purchase_credit` (udhaar taken) | − amount | open |
| `payment_made` | + amount | posted |
| `expense` | none (a vendor tag is optional) | posted |
| `adjustment` (discount or write-off) | towards zero, on the side named | posted |
| `reversal` | minus the original's effect | posted; the original becomes `void` |

## Settling udhaar

- **Allocations:** each record says how much of a payment or discount went to which udhaar entry.
- **Each payment settles only its own side:**
  - Money received settles credit sales.
  - Money paid settles credit purchases.
  - A party marked "both" keeps the two sides separate.
- **Order:**
  - Entries tied to the payment (`targets`, used by payment requests from Phase 5) come first.
  - Then oldest due date first. Udhaar without a due date counts as due on the day it was given.
  - Ties go to the older entry.
- **Statuses:**
  - `open`: nothing paid yet.
  - `partially_settled`: some of it is paid.
  - `settled`: fully paid. `settledOn` records the date.
- **Advances:**
  - Money beyond what is owed stays unapplied and counts as an advance. The balance goes past zero.
  - The next udhaar on that side uses the advance up automatically.
  - So a side never has both open udhaar and unapplied money.
- **Discounts:** a discount can be at most what is still due, so it never becomes an advance. "Purana hisaab clear" with a shortfall is a payment plus a discount, saved together.
- **Limits:** an allocation never exceeds its payment or its udhaar. The randomised tests check this and the balance rule after every save.

## Reversals

- History is never edited. A reversal is a new entry that names the original.
- It must have the same party and amount as the original.
- Saving it:
  - marks the original `void`;
  - removes that entry's allocations;
  - settles again, so freed money moves to other open udhaar or becomes an advance.
- A reversal can't be reversed.
- Udhaar that has a discount on it is reversed only after the discount.

## Saving

- One save holds 1–5 entries, plus up to 5 new customers or vendors, applied together.
- The request id makes a retry harmless: the same request never posts twice.
- **Preview:** `previewKhata` shows exactly what a save would store, with balances before and after.
- **Version check:** each party has a version. A save names the versions its preview saw. If a touched party changed in between (for example a payment arrived), the save stops: "Balance changed since preview. Review again."
- **LocalKhataStore:**
  - Keeps the khata in `localStorage` under `myfingrid-voice-split:khata:v1`, separate from the personal ledger.
  - Re-reads storage before every save. Another tab's change blocks the save only if it touched the same party.
  - A saved khata that can't be opened is kept unchanged, and saving pauses until it is reset.
- **Loading:** replays every entry from zero. Balances, statuses, settlements and settlement dates must all match what was stored.

## Due dates

All in India time. The app works out the date; the AI only quotes the phrase (`due-dates.js`).

| Said | Due |
|---|---|
| "15 din baad", "pandrah din mein", "in 15 days" | today + 15 |
| "agle hafte", "2 weeks" | + 7 days per week |
| "do mahine baad", "agle mahine" | same day, months later (31 Jan + 1 month → end of Feb) |
| "mahine ke end tak", "end of the month" | last day of this month ("agle mahine ke end" → next month's) |
| "5 tareekh", "by the 5th" | the next 5th |
| "23 Dec", "23/12" | that date, next year if it has passed |
| "kal tak", "parso tak" | + 1, + 2 |
| "Diwali tak", "Holi se pehle" | the app asks |

## Demo data

**Demo Kirana Store** is fictional. Its dates are set relative to the day the demo is first shown. The data is not saved until the first entry.

| Party | Balance | Why |
|---|---|---|
| Sharma Traders | ₹32,000 lena hai, overdue | "+₹15,000 udhaar" shows ₹47,000 after, as in the plan |
| Ramesh | ₹5,200 lena hai, overdue | "4,500 aaye, purana hisaab clear" asks about the ₹700 left |
| Pooja Stores | ₹4,500 lena hai | today's udhaar and UPI payment, for Aaj Ka Hisaab |
| ABC Distributors (distributor) | ₹30,000 dena hai, due in 5 days | covers "Distributor ko 25,000 settle karna hai" |
| Raju Transport (transport) | settled | "Transport wale ko 1,200 cash diya" is an expense |

## Voice and typed entries (Phase 4)

One sentence becomes one proposed entry. The rule parser (khata-parse.js) runs first; Groq is asked only when the rules can't produce a complete entry and AI is configured. Both paths give the same draft, so the same questions and checks apply.

Tense decides the intent:

| Words | Entry |
|---|---|
| "X ko … udhaar diya", "maal diya", "gave on credit" | Udhaar diya (credit sale) |
| "X se … aaye / mile / jama", "X ne … diye", "received from" | Jama (payment received) |
| "X se … maal liya", "bought on credit" | Udhaar liya (purchase on credit) |
| "X ko … diya" with no "udhaar" | Customer: udhaar diya. Vendor: paid against dues if you owe them at least that much; an expense if you owe them nothing; otherwise the app asks |
| "kiraya", "bijli", "chai-paani", "salary" with an amount | Expense |
| "X ko … dena hai / karna hai / bhej do", "need to pay" | Payout request (queued for approval; no ledger change, vendors only) |
| A name and an amount, no verb | The app asks: diya, liya, aaya ya dena hai? |

Who it is for, in this order: exact name or alias (honorifics such as ji or bhai removed), a vendor role tag ("transport wale", "distributor"), sound-alike suggestions you must tap, then **New customer: X** or **New vendor: X**.

Questions the app may ask before the preview:

- **Hisaab clear mismatch:** "purana hisaab clear" when the amount is less than what's due offers Discount ₹X, Keep ₹X due or Edit amount. A discount is saved as a separate adjustment entry. More than what's due offers keeping the extra as an advance.
- **Due date:** festivals ("Diwali tak") and unreadable phrases ask for a date (7 days, 15 days, end of month, or no due date).
- **One amount at a time:** two amounts in one sentence ask which one this entry is.
- **Repeat:** the same party, amount and type within 10 minutes asks "Add again?".
- **AI doubt:** a field the model marked uncertain is asked about, never assumed.

The preview shows the amount in figures and Hinglish words ("₹15,000 · pandrah hazaar"), the party, method, due date, discount, what it settles, any advance, and the balance before and after. Entries of ₹1 lakh or more need an extra tick. Unclear speech gives a tentative preview whose button reads **Words are correct · Good to go**; a spoken "good to go" can't accept unclear words. If the balance changed in another tab, the preview is rebuilt with "Balance changed since preview. Review again."

"Pichli entry galat thi" previews a reversal of the latest voice or manual entry; saving marks the original void and undoes its settlements. "Sharma ka QR banao" and "Ramesh ko reminder bhejo" open that customer's Collect screen (next section); vendors and unknown names are refused.

What the AI receives in Business mode: the words and today's India date only. No customer names, balances or merchant details are sent. The model's due date, amount and method are not trusted: the app reads them again from the words (K error codes in docs/COMMANDS.md).

## Collections and auto-settlement (Phase 5)

Everything here is simulated. The only payment rail that runs is the mock rail (public/khata/mock-rail.js); Razorpay, Cashfree and Setu are disabled stubs in lib/payments/rail.js. The app never holds or routes money.

**Payment link.** Collect ₹X (from a customer's ledger, or by voice) creates one link for that customer's open udhaar, oldest due first (up to 20 entries). It has a reference `KH` + 10 characters, a 32-character token and expires after 7 days (India date). Asking again for the same udhaar reuses the open link instead of creating a second reference for the same money. The link status is worked out from the khata, never stored:

| Status | When |
|---|---|
| Paid in full | Money tagged with the reference covers the link amount |
| Partly paid | Some money arrived; the rest is still due |
| Cleared | Nothing on the link is still open (for example, settled in cash) |
| Expired | Past the expiry date with money still due |
| Open | Nothing paid yet |

**QR and pay page.** The QR encodes the link `/pay/?t=<token>`, drawn on the device from the bundled qrcode-generator library (MIT, licence in vendor/licenses; pdf.js for PDF bills is bundled the same way, Apache-2.0). The pay page is a simulated checkout labelled SIMULATED. Without the server khata it works only in the browser that created the link; with it (Phase 9, below) a phone that scans the QR can pay. A real UPI deep link (`upi://pay?pa=…&am=…&tr=…`, public/khata/upi.js) is used only once a merchant saves a UPI ID; the demo shop has none. A UPI app gives no confirmation back to the app, which is why the demo uses the mock rail.

**Reminders.** WhatsApp and SMS buttons open the merchant's own app with a prefilled message ("Namaste Sharma Traders ji, Demo Kirana Store ka ₹47,000 baaki hai…"). The merchant sends it; the app never sends a message itself.

**Webhook check.** Every payment event is signed with HMAC-SHA256 over `timestamp.body` in the `x-mock-signature: t=…,v1=…` header and accepted only within 5 minutes. An unsigned, stale or altered event is refused before anything is matched. Simulated UTRs start with `SIM` so they can never pass for real ones. The offline demo signs with a fixed demo value that is not a credential; the server webhook (Phase 9) uses `MOCK_WEBHOOK_SECRET`.

**Matching (reconcile.js), first match wins:**

| Tier | Match | Result |
|---|---|---|
| Repeat | Same event id seen before | Nothing saved |
| T1 | Event carries a known link reference | Applied: a Jama (UPI) entry settles that link's udhaar, oldest first |
| T2 | UTR already on an entry or event | Recorded as a duplicate; balance unchanged |
| T3 | A spoken or typed Jama of the same amount for that customer, within 48 hours, with no UTR yet | Attached: the UTR goes on the spoken entry; no second entry |
| T4 | Exactly one customer's balance equals the amount | Suggested in Unidentified receipts; you tap to apply |
| T5 | Anything else | Waits in Unidentified receipts: Assign to a customer, or Ignore |

Only T1 (an exact reference) settles automatically, and only while the link is open and for no more than it still has due. A payment on a link that is already paid, cleared or expired, or one larger than what is left on it (another link already took that udhaar), waits in Unidentified receipts instead, so a double tap on Pay, a replayed checkout or an old QR never settles the same udhaar twice. A spoken payment is matched (T3) only if it was UPI or had no method; a spoken cash payment never absorbs a UPI one. A failed or refunded payment whose UTR was applied saves a reversal, so the udhaar comes back, but only for the full amount and the same link; a partial refund or another link's reference is recorded and ignored (shortcut: partial refunds are not recorded). One with an unknown UTR is recorded and ignored. Saying a UPI payment that a link already brought in (same customer and amount, within 48 hours) asks "Add it again?" first. Every event is saved with the khata and checked again on load: unique event ids, known statuses and types, applied events pointing at a real entry with the same UTR.

**Demo console** (Collect screen, marked SIMULATED): Full payment, Partial payment (half, to the rupee), Duplicate webhook (the last event again) and Unknown payer (₹777, no reference). An udhaar row on the Collect screen that turns Settled flashes green once; reduced-motion turns the flash off. A save that meets a change from another tab is retried once on fresh data; other tabs update through the browser storage event.

## Payouts with two-step approval (Phase 6)

Voice can **queue** a payout; it can never approve or send one. Everything here is simulated: the mock rail answers instead of a bank, and no money moves.

**Step 1, queue (voice or typing).** "Distributor ko 25,000 settle karna hai" previews "Payout queued · ₹25,000 (pachchees hazaar) · ABC Distributors · Pay to A/c ••4321 · DEMO0000001 · IMPS (saved details)". Good to go only adds it to the queue as *pending approval*; balances don't change. "Aaj saare distributors ko settle karo" (or "saare vendors ko payment karo") opens Payouts with each matching vendor's dues not yet in a payout, for you to check and tap **Queue**.

**Step 2, approve (Payouts screen only).** Tick the lines (up to 5; more than one is a batch), tap **Approve & send**, and enter the app PIN. The prompt repeats the total in figures and words. A spoken or typed "approve", "manzoor karo" or "मंज़ूर" in the Khata dialog is refused with an explanation and never sent to the AI; an open preview stays as it was.

| Rule | Detail |
|---|---|
| App PIN | 4–6 digits, not a repeated digit or a straight run (1234, 9876). Set on first approval, entered twice. Only a salted PBKDF2-SHA-256 hash is kept on the device. Five wrong tries lock approval for 5 minutes, across reloads. |
| Saved details only | Money goes only to the vendor's saved payee: typed on the Payouts screen, kept as a masked label (`A/c ••4321 · IFSC` or `ra****@okmock`) plus the rail's token, never the full number. The khata refuses payee records from voice, webhooks or simulations. |
| 24-hour wait | New or changed details can't be used for 24 hours. A payout approved against details that were replaced since is refused. |
| Method | UPI for a UPI payee up to ₹1,00,000; bank: IMPS up to ₹5,00,000, NEFT above. |
| Daily cap | ₹2,00,000 approved per India day; failed payouts don't count. |
| Cancel | Any line can be cancelled before approval. |

**Step 3, the bank run (simulated).** Each line goes to the rail on its own, with the payout id as the idempotency key, so a retry after a timeout returns the same payout instead of paying twice. About a second later the rail's signed notice arrives:

| Notice | Effect |
|---|---|
| processed | A "Paid against dues" (payment_made) entry with the SIM UTR, settling the vendor's dues oldest first |
| failed | Status Failed with the reason; no ledger change |
| reversed (after processed) | A reversal entry; the dues come back |
| the same notice again, or a late one | Nothing changes |

A failed line never stops the others. A payout's payment can't be undone with "pichli entry galat thi" or a hand-made reversal; only the bank's reversal notice can. Lines left mid-way by a reload resume when Payouts opens. Payout statuses only move forward: pending approval → approved → processing → processed (→ reversed) or failed; cancelled only before approval. Every saved payout is checked again when the khata opens (its payee, method, 24-hour wait and payment entry).

**Demo console.** "The next payout fails at the bank" makes the next line fail. The demo shop's vendors come with saved details (ABC Distributors by bank, Raju Transport by UPI), added 30 days before the demo starts; older saved demo khatas gain them on load.

Not in this build: a passkey instead of the PIN, and two-person approval above a limit (shops on an account already approve on the server with a recent email code; see below), and a durable rail (the mock rail's memory resets on reload; the ledger's status checks still stop a second payment).

## GST tagging (Phase 7)

GST details are for the merchant's own books. The app does **not** make GST tax invoices or e-invoices (IRN), and checks a GSTIN offline only.

**On only with a GSTIN.** Khata home → **GST settings & summary**. A GSTIN is saved only if its format, state code and mod-36 check character are right (`27AAPFU0939F1ZV` passes; change any one character and it fails). The demo shop can tap **Use demo GSTIN**: `27ZZZZZ9999Z1Z8`, made up (no real PAN starts with ZZZZZ), Maharashtra. **Turn off GST** removes the GSTIN; entries already saved keep their tax. With GST off, a sentence that mentions GST still saves the spoken amount, and the preview says "Not recorded: GST is off".

**Which entries.** Udhaar diya (sales), Udhaar liya (purchases) and expenses. Payments carry no GST; "18% GST ke saath aaye" says "Not recorded: GST goes on the sale or purchase, not the payment."

**Rates** come from the date-ranged table in `public/khata/gst.js` (configuration, not logic):

| Rate | Valid for entries dated |
|---|---|
| 0%, 5%, 18% | from 1 Jul 2017 |
| 40% | from 22 Sep 2025 |
| 12%, 28% | 1 Jul 2017 – 21 Sep 2025 |
| 3%, 0.25% (special) | from 1 Jul 2017 |

**Words and questions.** The app reads GST from your words itself, also when the AI read the rest of the entry, and never counts a rate or an HSN code as the amount.

| Said | Result |
|---|---|
| "plus 18% GST", "+GST", "GST alag", "GST extra" | Tax on top: the entry is the amount plus tax |
| "GST milake", "GST included", "जीएसटी मिलाके" | Tax inside the amount |
| GST without a rate | "Which GST rate?" 0% / 5% / 18% / 40% / Without GST |
| 12% (or 28%) on a current entry | "12% was removed on 22 Sep 2025. 5% or 18%?" (28%: 18% or 40%) |
| neither inside nor on top | "Is GST inside ₹10,000, or added on top?" |
| "IGST", "inter-state", "doosre state" | IGST; otherwise CGST + SGST, and the preview says the place of supply was not known |
| "HSN 1006" | Kept with the tax; a code that is not 4, 6 or 8 digits gets a question (or Skip HSN) |

Every GST question also offers **Without GST**.

**Paise maths.** Exclusive: tax = round-half-up(taxable × rate ÷ 10,000). Inclusive: taxable = round-half-up(total × 10,000 ÷ (10,000 + rate)), tax = total − taxable. CGST = floor(tax ÷ 2), SGST = the rest (the odd paisa); IGST = all of it. Taxable + CGST + SGST + IGST always equals the entry amount; the khata recomputes this on every save and every load and refuses an entry whose numbers differ, whose rate did not apply on its date, or (for new entries) when GST is off.

| Example | Entry | Taxable | Tax |
|---|---|---|---|
| Sharma Traders ko 15,000 ka maal udhaar diya plus 18% GST | ₹17,700 | ₹15,000 | CGST ₹1,350 + SGST ₹1,350 |
| … 11,800 … GST milake, 18% | ₹11,800 | ₹10,000 | CGST ₹900 + SGST ₹900 |
| … 5,000 … GST 5% alag IGST | ₹5,250 | ₹5,000 | IGST ₹250 |

The preview shows a **GST** line (rate, included or added, taxable, the split, HSN) and, when the state was not said, **Place of supply: Not known, so CGST + SGST**. The party ledger marks taxed entries "GST 18%". The GST screen shows this month's sales and purchases with GST, taxable value and CGST/SGST/IGST; reversed entries are left out. It does not work out what is payable to the government.

Not in this build: customer or vendor GSTINs and states (so the place of supply comes only from the words), GST on discounts, credit notes for reversed taxed entries, HSN lookup, invoice numbering and GST returns.

## Server khata and paying from a phone (Phase 9)

Everything is still simulated: the mock rail is the only rail, and no money moves. This needs the owner to apply the migration, set the server settings and deploy (see [HOSTING.md](HOSTING.md#server-khata-phase-9)). Until then, and always in Docker or a local run, the khata stays in the browser exactly as in Phases 3–8.

**Where the khata lives.** Each signed-in owner (an anonymous guest session for the demo) has one khata row in `public.khata_ledgers` in the dedicated Mumbai Supabase project: the whole khata as one JSON snapshot with a version number, checked by the same khata-domain.js on every save, load and webhook. Row-level security lets an owner read only their own row, and nobody writes the table directly:

| Who | Can do |
|---|---|
| The owner (browser) | Read their own row; save it with `save_khata(expected_version, new_khata)`, which refuses a stale version (SQLSTATE 40001) |
| Service role (webhook and demo handlers only) | `khata_service_find(reference, link_token)`: the khata holding exactly that pay link; `khata_service_save(merchant, expected_version, new_khata)`: the same version check |
| Realtime | `public.khata_heads` (merchant, owner, version) only, so a device hears that a new version exists and then reads its own row |

**One pay link, one khata.** With `20261209180000_khata_link_claims.sql`, the first khata to save a link's reference or token claims it in `private.khata_link_claims`, which no user can read or write. A save that adds a link another khata already holds is refused as a whole (SQLSTATE 23505; the device says nothing was saved), so nobody can copy a reference off a pay page into their own khata and divert its payments. Lookups follow the claim. A link that two khatas already held before the migration is marked disputed: the webhook and the pay page refuse it with 409, the provider retries, and both holders keep saving everything else until the owner settles it (the SQL is at the end of the migration).

shortcut: one snapshot per merchant instead of the relational tables of plan section 5.6; move to tables when staff accounts or heavy multi-device writing arrive.

**On the device.** The copy in the browser is a cache, so the Khata opens at once.

- First connection: this device's khata (or the fictional demo shop) becomes the cloud copy. After that, the cloud copy wins when a device connects.
- A save goes to the cloud with the version it was built on. If a payment landed meanwhile, the device re-reads the khata and redoes the save, which re-checks only the customers and vendors it touches (up to three tries). A change to the same customer stops with the fresh khata to review, as between two tabs.
- A cloud failure keeps the preview and says nothing was saved. If the cloud can't be reached on a device that has connected before, the cached khata is shown and saving is paused, so two copies never drift apart. A device that never connected keeps the browser-only khata.
- Realtime news of a newer version pulls it in and redraws the screen: this is how the laptop settles when a phone pays.

**Signed webhook** (`POST /api/webhooks/mock`). The server checks the HMAC on the raw body with `MOCK_WEBHOOK_SECRET` (5-minute window) before reading anything, then finds the one khata holding that exact reference, matches it with the same reconcile.js as the browser, and saves by version. A save that meets a newer version is matched again on the fresh khata (three tries, then 503 so the provider retries). A repeated event changes nothing. An event without a known reference, or a reference claimed by two khatas, is not routed to anyone. shortcut: a real provider sends each merchant's events to that merchant's own account; per-merchant webhook accounts come with a real rail.

**Paying from a phone** (`POST /api/demo?action=checkout|mock-pay`, only when `DEMO_MODE=1`). The link's 32-character token is the only key; requests must be same-origin JSON.

| Action | Result |
|---|---|
| checkout | Shop name, the customer's display name, reference, amount due and link status |
| mock-pay | A simulated full payment of what is due, signed with the server's webhook secret and sent through the webhook path above; refused (409) when the link is paid, cleared or expired |

The pay page tries the server first. If the server khata isn't there and this browser has never connected to the cloud khata, it falls back to the link saved in this browser (the Phase 5 behaviour). Limits: 10 actions a minute per link and 60 a minute per server instance (shortcut: per-instance counters; move to durable counters like the AI quota if abused).

**Logs** from both handlers hold only a request id, status, stage and elapsed time: never amounts, names, references, UTRs, VPAs, phone numbers or GSTINs.

**Not built, on purpose.** A server save for guest khatas: the guest saves straight through `save_khata`, which already checks the owner and version, so a server hop would add delay without adding protection. (Shops on an account do save through `/api/khata`; see below.) `/api/demo?action=simulate`: the Collect screen's demo console signs its events in the browser and saves them through the same cloud version check. A daily server job is not part of Phase 9.

## Shops on a Voice Split account (plan B1′)

Signed in with Clerk, Business opens the account's own shop. Signed out, nothing changes: the device's guest khata works as before.

- **Where it lives.** The same `khata_ledgers` row and pay-link claims, with no guest owner, and a `merchant_members` row (owner or staff; one shop per person). Only `/api/khata` reaches it, with the service role, after verifying the Clerk session token.
- **Starting.** Move this device's khata (the server checks this device's anonymous guest session with Supabase Auth, then moves the row: same merchant id, version and pay links), start with the fictional demo, or start empty with a name. The server builds the first khata; the browser never uploads one.
- **Saving.** Compare-and-swap by version. The server compares the new khata with the stored one first (`public/khata/khata-rules.js`):
  - entries keep their id, type, amount and party (corrections are new entries);
  - saved payout details are only added;
  - payouts are never removed, new ones start pending, and approval details never change from the browser;
  - only the GSTIN of the business changes.
- **Approval (plan B2′).** Only on the server, through `/api/khata` action `approve`:
  - only the shop's owner;
  - after the device PIN;
  - with an email code from the last 5 minutes. Clerk's `fva` claim is checked on the server; when it is older, the PIN form asks for a code Clerk emails.
  - The server runs the same `approvePayouts()` with its own clock and saves by version.
  - The browser can never save an approval. The simulated bank still moves an approved payout on.
- **Other devices.** No Realtime for shops (the browser has no database session): a version check every 30 seconds while the page is visible, and when it comes back into view.
- **Signing out** removes the shop's copy from the device.

Fictional data only. Logs hold only a request id, status, stage and time.

### Staff (plan B3)

- **Inviting.** The owner opens **Team** and invites an email address. The app sends no email: the owner tells the person.
- **Joining.** That person signs in with Clerk and sees **Join <shop> as staff**. The server matches the invitation only against the account's verified addresses, which it reads from Clerk. The invitation is then used up. A person already in a shop must leave it first.
- **What staff can do.** Record entries and queue payouts. The server refuses a staff save that changes the business (GSTIN included), vendor bank and UPI details or AutoPay; those screens are hidden for staff with a short note. Only the owner approves payouts.
- **Removing and leaving.** The owner removes staff or withdraws an invitation. Staff can leave. Within half a minute, a removed person's device drops the shop's copy and says so. The owner can't be removed and can't leave.

## AutoPay and reminders (Phase 11)

Both are stretch features and both are simulated: no mandate reaches a bank or UPI app, and the app never sends a message.

**AutoPay (UPI mandate)** sits on a customer's Collect screen, for a fixed monthly amount such as a supply contract or rent. The rules live in khata-domain.js, so a save built any other way is refused the same way; the screen's buttons come from public/khata/mandates.js.

| Step | What the ledger checks |
|---|---|
| **Set up AutoPay** (amount, debit day 1–28) | Customers only, one live AutoPay each; a fresh `MD…` reference; runs for a year from the day it is set up |
| **Customer approves (UPI PIN)** | Simulated one-time approval; statuses only move forward: created → approved ⇄ paused → cancelled or ended |
| **Send pre-debit notice** | At least one India day before the debit date; one debit per date; one notice open at a time |
| **Run debit: paid / declined** | Only on or after the debit date and at least 24 hours after the notice. Paid saves an AutoPay UPI payment (UTR `SIM…`, reference = the mandate) that settles udhaar oldest first; declined changes no balance |
| **Pause / Cancel** | An open notice is withdrawn; **Resume** can notice the same date again |

- **No-PIN limit:** a debit up to ₹15,000 runs without the customer's PIN (₹1,00,000 for mutual funds, insurance and credit-card bills, kept in the rules but not offered on screen). Above that the debit is never run: the notice sends a pay link for what the customer owes instead, and the mandate shows "above ₹15,000, so a pay link went out instead of a debit".
- The amount is fixed. A debit larger than what is owed leaves the customer with advance credit (shown as Dena hai), as any overpayment would.
- Khatas saved before Phase 11 gain an empty AutoPay list when they open, on the device and on the server.
- shortcut: no same-month retry after a declined debit (real AutoPay allows limited retries); the next notice is for next month. Add retries with a real rail.
- shortcut: the merchant taps **Send pre-debit notice**; plan section 5.8's 09:00 IST job (`/api/cron`) is not built. Add it with the server khata when the owner wants scheduled work.
- Not built: setting up AutoPay by voice (the plan's `mandate_setup` intent). Voice says nothing about mandates; the Collect screen is the only way in.

**Reminders for today** on the Khata home list each customer with unpaid udhaar due in 2 days, due today, or exactly 1 or 7 days overdue (plan section 5.8), one row per customer, earliest due first. Vendors never appear. Tapping a row opens Collect, where the merchant sends the WhatsApp or SMS link from their own phone. The fictional demo shop always has Ramesh 7 days overdue on the day it is created. shortcut: worked out when the screen draws, not by a 09:00 IST job; the same `/api/cron` upgrade applies.
