# myFinGrid Voice: unified engineering plan

**Pillar 1:** Personal Split (voice bill-splitting).
**Pillar 2:** Business Khata & Automated Settlement for Indian small businesses (MSMEs).

**Status:** approved on 2026-12-09 with the recommended defaults in section 14. Built one phase at a time; each phase is a pull request into `main`.
**Prepared:** 2026-12-08, for the Scaler Whispr competition (Bangalore).
**Detail for Pillar 1** (split calculator, extraction schema v2, saved-data version 3) lives in [SMART_SPLIT_PLAN.md](SMART_SPLIT_PLAN.md). This document is the master plan. It summarises Pillar 1, specifies Pillar 2 in full, and defines what both share.

---

## 0. Summary

- **One voice core, two mode packs.** Capture, transcription, language detection, number reading, name matching, the AI call, and the "confirm before save" rules are shared. Each mode adds its own extraction schema, rule parser, validation, preview, and save path.
- **Different storage per mode, chosen on purpose.**
  - Personal Split stays on the device, as today.
  - The business ledger (Khata) also needs to live on a server. Payment confirmations from payment companies (webhooks), due-date reminders, and payout status updates arrive when the browser is closed.
  - Every Khata calculation is a pure JavaScript module that runs the same way in the browser and on the server. That allows a Khata store kept entirely in the browser. The credential-free Docker build and the offline stage demo use it, and it runs the same code as the server-backed store.
- **The safety rule, extended:**
  - The LLM extracts. Deterministic code computes. A person confirms.
  - Voice can *queue* a payout but can never *approve or send* money.
  - A webhook settles an entry automatically only when it carries our exact payment reference. Weaker matches become suggestions the merchant taps to accept.
- **Regulatory checks** (verified December 2026; sources at the end):
  - GST 2.0 removed the 12% and 28% slabs on 22 Sep 2025. Current slabs are 0 / 5 / 18 / 40%.
  - Peer-to-peer (P2P) UPI collect requests ended on 1 Oct 2025. Merchant collect requests still exist.
  - RBI's E-mandate Framework 2026 keeps two limits for recurring debits:
    - ₹15,000 per debit without a second authentication step, which RBI calls "additional factor of authentication" (AFA).
    - ₹1,00,000 only for mutual-fund subscriptions, insurance premiums and credit-card bill payments.
  - Each debit needs a notice to the customer at least 24 hours before it.
- **A plain `upi://pay` link never produces a webhook.** The money goes straight from the customer's UPI app to the merchant's bank, and nobody notifies us. Automatic reconciliation needs a link issued by a payment aggregator (PA). For the hackathon, that aggregator is mocked: real code path, simulated money.
- **The app never holds or routes funds.** Money always moves payer → regulated PA or bank → merchant's account.

---

## 1. Product boundaries: changes to AGENTS.md

[AGENTS.md](../AGENTS.md) is the repo's working agreement. Pillar 2 needs these changes, and each will be recorded there and in [BUILD_LOG.md](BUILD_LOG.md) when implemented.

| AGENTS.md today | Proposed |
|---|---|
| "No … money transfer" | Still true for the hackathon: only a mock payment rail runs. Real rail adapters exist as disabled stubs behind environment flags. |
| "Use fictional fixtures only" | The demo merchant and its customers/vendors are fictional. Real business data needs login and data-protection consent (section 11). |
| "Never invoke SpeechSynthesis" (read-aloud disabled) | "Aaj Ka Hisaab" asks for a spoken summary. **Decision 8:** an opt-in "Speak summary" button, off by default, or visual only. |
| "No service-role credential" anywhere | Webhooks and the daily job need server-side database writes without a user session. **Decision 7:** a Supabase service-role key in the server environment only, used only by the webhook and daily-job handlers. |
| "No visible login" | Fine for the demo (an anonymous guest owns the demo merchant). Real merchants and owner/staff approval roles need phone-OTP login. That is out of hackathon scope. |
| "Equal splits only" (Pillar 1) | Already proposed in SMART_SPLIT_PLAN.md. |

Naming note: "Vyapar" is also the name of a popular Indian billing app. Consider "Business" or "Dukaan" as the mode label to avoid confusion on stage.

---

## 2. Unified architecture

```
┌──────────────────────────── Browser ────────────────────────────┐
│  Mode switcher:  [ Personal ]  [ Business / Khata ]              │
│                                                                  │
│  SHARED VOICE CORE                                               │
│   hold-to-speak → speech (Web Speech, best of 3) → capture-review│
│   auto-language → numbers (+ SMB words) → name-match             │
│   ai-client / ai-runner (mode-aware) → confirmation tickets      │
│                                                                  │
│  MODE PACKS                                                      │
│   Personal: WorkspaceFlow · split-engine · domain · storage      │
│             (localStorage, schema 3) → optional cloud backup     │
│   Khata:    KhataFlow · khata-domain · gst · due-dates · upi     │
│             reconcile · reminders · summary · KhataStore         │
│             ├─ LocalKhataStore (browser; Docker/offline demo)    │
│             └─ CloudKhataStore (server API + Supabase Realtime)  │
└──────────────────────────────────────────────────────────────────┘
            │ HTTPS (same origin)            ▲ Realtime updates (wss)
┌───────────▼─────── Server (Vercel bom1 / server.mjs) ────────────┐
│ /api/interpret (mode) · /api/khata · /api/webhooks/:provider     │
│ /api/demo (DEMO_MODE only) · /api/cron (CRON_SECRET)             │
│ Payment rail adapters: mock (on) · razorpay / cashfree (stubs)   │
└───────────┬──────────────────────────────────────────────────────┘
            │
┌───────────▼─────── Supabase (Mumbai) ────────────────────────────┐
│ guest_ledgers (personal backup, existing) · khata tables + RLS   │
│ commit function (version check) · summary function · AI quota    │
│ Realtime                                                         │
└──────────────────────────────────────────────────────────────────┘
External: Groq (LLM) · browser speech service · WhatsApp/SMS via
click-to-chat links (no API) · payment aggregator (future; mocked)
```

### Mode pack interface

```js
// public/mode.js: both modes implement this; the voice core never knows which mode it serves.
{
  id: 'personal' | 'khata',
  schemaName: 'voice_command' | 'khata_command',  // the server picks the Groq schema and prompt from this
  createFlow(context),            // WorkspaceFlow | KhataFlow: the same ticket/confirmation contract
  ruleParse(text, context),       // fast path; returns a complete proposal or null
  buildContext(text),             // minimal data sent to the AI (relevant names only)
  receiveInterpretation(value),   // validate evidence, then resolve into a draft or a question
  renderPreview(draft),           // preview data for the shared preview shell
  commit(draft),                  // personal: localStorage save with version check; khata: KhataStore.commit
}
```

Rules every flow follows (they exist today in `VoiceFlow` and carry over unchanged):

- Turn tickets (generation and revision counters) so stale results are ignored.
- Unclear transcripts must be accepted by the user before use.
- Only a complete preview can be confirmed, by a button or an exact confirmation phrase. A generic "haan" or "yes" never saves.
- Any edit cancels the old confirmation.
- A failed save keeps the draft.
- Mode, group, or identity can't change while a draft is open.

**Refactor policy:** `KhataFlow` is a new class that reuses the helpers (`isConfirm`, `isCancel`, the prompt tables, the ticket pattern). It does **not** refactor `WorkspaceFlow`, which keeps the 191 existing tests stable. A shared `flow-core.js` gets extracted later only if duplication actually hurts.

---

## 3. Shared voice core changes

- **`/api/interpret` takes `mode`.**
  - The server picks the schema and prompt for that mode.
  - Request validation is per mode.
  - The quota is shared. **Decision 4:** limits for demo day.
- **Minimal context to the AI.**
  - Khata sends only the merchant name and at most 10 *candidate* customers/vendors (names, aliases, role tags) that appear to be mentioned, chosen first in the browser by `name-match.js`.
  - This keeps prompts small (faster) and avoids sending the whole customer list to an outside service.
- **Number words added to `numbers.js`:**
  - "hazaar" and its spellings "hajaar"/"hazar"; "lakh/lac".
  - "Peti" means ₹1 lakh, but only in a money context. "2 peti aam" means two crates, so it stays a quantity.
  - "Khokha" means ₹1 crore.
  - "Saade chaar hazaar" (4,500), "pachees sau" (2,500, already works), "4.5k", "15k", "15,000/-".
- **Payment-method words:**
  - Cash: "cash", "nakad", "nagad".
  - UPI: "UPI", "GPay", "PhonePe", "Paytm", "QR se".
  - Bank: "bank", "NEFT", "IMPS", "RTGS", "account mein".
  - Cheque: "cheque".
- **Mode commands** are handled by the rule parser, not the AI: "business mode", "khata mode", "personal mode".
  - When a Khata-style sentence is spoken in Personal mode (or the reverse), the app shows a switch suggestion. It never switches by itself.
- **Speed (from Pillar 1):**
  - Try the rule parser first; call the AI only when the rule parser's result is incomplete.
  - Remove the duplicate login check before the quota call.
  - Wake the server function when the button is pressed.
  - Add per-stage timing headers so rehearsals give real numbers.

---

## 4. Pillar 1 summary: Personal Split

Unchanged from [SMART_SPLIT_PLAN.md](SMART_SPLIT_PLAN.md):

- **Split types:** equal / exact / percent / shares / "the rest" / exclusions / tip-tax, calculated in paise.
- **Extraction schema v2.** The LLM never does arithmetic.
- **Saved-data version 3.** Each non-equal expense stores `split: {method, input}`, and shares are recalculated on load to check them.
- **Name suggestions** need a tap; nothing is matched silently.
- **Preview** shows the split breakdown, the words highlighted by role, and a split editor.

Personal data stays on the device with the optional cloud backup.

---

## 5. Pillar 2: voice-driven business ledger ("Bahi-Khata")

### 5.1 Intents

The verb's tense decides between *recording something that happened* and *queueing something to do*. "Diya / liya / aaye / mile" means done. "Dena hai / karna hai / bhejna hai" means to do. With no verb, the app asks "Diya ya dena hai?".

| Intent | Hinglish cues | Ledger effect |
|---|---|---|
| `credit_sale` (udhaar given) | "X ko … udhaar diya", "maal diya, baad mein dega" | Customer owes more. Entry is **open**, with a due date if one was said. |
| `payment_received` (jama) | "X se … aaye / mile / aa gaye / jama kiye", "UPI pe aa gaye" | Customer owes less. The money is applied to open udhaar, oldest due date first, or to all of it for "hisaab clear". |
| `purchase_credit` (udhaar taken) | "X se maal udhaar liya", "baad mein dena hai" (when buying) | The business owes the vendor. Entry is **open** as a payable. |
| `payment_made` | "X ko … diya" (past tense) when the vendor has an open payable | Business owes less; applied to open payables. |
| `expense` | "Transport wale ko 1,200 cash diya", "kiraya diya", "chai-paani" | Cash out. No balance change. Optional vendor tag. |
| `payout_request` | "X ko … dena hai / settle karna hai / bhej do" | Adds a payout to the queue as **pending approval**. No ledger effect until it is paid. |
| `collect_request` | "Sharma ka QR banao", "payment link bhejo" | Creates a payment request (link or QR). |
| `reminder_request` | "Sharma ko reminder bhejo", "paise maango" | Prepares a WhatsApp/SMS reminder link. |
| `summary_query` | "Aaj ka hisaab", "aaj kitna udhaar baaki / settle hua" | Read-only "Aaj Ka Hisaab". |
| `party_balance_query` | "Sharma ka kitna baaki hai" | Read-only. |
| `reversal` | "Pichli entry galat thi, cancel karo" | A preview of a reversal entry. History is never edited. |
| `mandate_setup` (stretch) | "Har mahine 1 tareekh ko 8,000 auto-debit" | Mandate draft (section 6.4). |
| `unknown` | anything else | The rule parser, then a clarifying question. |

`payment_made` versus `expense`: if the vendor has an open payable of at least the amount, "X ko N diya" pays it down. Otherwise it is a cash expense. The preview always says which ("Paid against dues" or "Expense").

### 5.2 The four example sentences

| Spoken | Extracted | Result in the preview |
|---|---|---|
| "Sharma Traders ko 15,000 ka maal udhaar diya, 15 din baad due" | `credit_sale`, party "Sharma Traders", amount "15000", item "maal", due in 15 days | Udhaar ₹15,000 (pandrah hazaar). Due 23 Dec 2026. Sharma Traders' balance after: ₹47,000 owed to you. Option: send pay link. |
| "Ramesh se 4,500 UPI pe aa gaye, purana hisaab clear" | `payment_received`, party "Ramesh", amount "4500", method UPI, `settlesAll: true` | If Ramesh owed exactly ₹4,500: all entries settled. If he owed ₹5,200: the app asks "₹700 still due. Mark it as a discount, or keep it due?" |
| "Transport wale ko 1,200 cash diya" | `payment_made`/`expense`, role "transport", amount "1200", method cash | The role tag matches a vendor tagged "transport". If there is none or several, the app asks. With no open payable it is a cash expense. |
| "Distributor ko 25,000 settle karna hai" | `payout_request`, role "distributor", amount "25000" | A payout queued for approval. Bank or UPI details come from the saved vendor record, never from the voice command. |

### 5.3 Extraction schema: `khata_command` (Groq strict mode)

```jsonc
{
  "entries": [{                                   // 0–5; several entries in one command are allowed
    "sourceText":   "string",                     // exact quote of this entry's words (same check as today)
    "intent":       "credit_sale|payment_received|purchase_credit|payment_made|expense|payout_request|collect_request|reminder_request|summary_query|party_balance_query|reversal|mandate_setup|unknown",
    "partyText":    "string|null",                // "Sharma Traders", "Ramesh"; exactly as heard
    "partyRoleText":"string|null",                // "transport wale", "distributor"
    "amountText":   "string|null",                // digits after reading words: "15,000" / "pandrah hazaar" / "ek peti" → "15000" / "100000"; no arithmetic
    "method":       "cash|upi|bank|cheque|card|null",
    "itemText":     "string|null",                // "maal", "cement"
    "quantityText": "string|null",                // "50 bags", "2 peti"
    "due": { "phraseText": "string|null",         // "15 din baad"; the app calculates the date
             "kind": "relative_days|relative_weeks|relative_months|day_of_month|month_end|absolute|null",
             "n": "integer|null" },
    "settlesAll":   "boolean",                    // "purana hisaab clear", "pura settle"
    "referenceText":"string|null",                // a spoken UTR or invoice number
    "gst": { "mentioned": "boolean", "rateText": "string|null",
             "inclusive": "boolean|null",          // "GST milake" = true, "plus GST" = false
             "hsnText": "string|null" },
    "summary": { "period": "today|yesterday|this_week|this_month|null" },
    "dateText":     "string|null",                // when it happened, if not today
    "uncertain":    [{ "field": "intent|party|amount|method|due|gst|date", "reason": "string" }]
  }]
}
```

**Rules for the model** (in the prompt, and re-checked in code):

- Never calculate dates, balances, or tax.
- Never correct or merge names.
- Never invent bank or UPI details.
- Use the tense rules from section 5.1.
- "Peti" means money only next to a money cue.
- Report doubt in `uncertain`; any entry there forces a question.

### 5.4 Deterministic checks and resolution

| Step | Rule |
|---|---|
| Words appear in the transcript | Party, item and reference text, plus every number (amount, quantity, due days, GST rate), must appear in `sourceText`. Each number must be used exactly once. |
| Customer/vendor matching | In order: exact name; alias, after removing honorifics (ji, bhai, bhaiya, sahab, seth, didi, uncle, aunty); role tag ("transport wale" → vendor tagged `transport`); suggested match the user must tap (rules shared with Pillar 1); finally, offer **"New customer: Sharma Traders"** in the preview. New customers are normal in a business, unlike in personal groups. |
| Large amounts | Every Khata preview shows the amount in figures **and words** ("₹15,000 · pandrah hazaar") to catch speech errors such as fifteen/fifty or pandrah/pachaas. Amounts of ₹1 lakh or more get a highlighted confirmation. Entries are capped at ₹1 crore (the existing `MAX_AMOUNT`). |
| Due dates (IST) | "15 din baad" = date + 15. "Agle hafte" = +7. "Mahine ke end tak" = last day of the month. "5 tareekh" = the next 5th. "Kal" before a due date = tomorrow. "Kal" with a past-tense verb = yesterday. Otherwise the app asks. "Diwali tak" and other festivals: the app asks. |
| "Hisaab clear" | If the amount received equals what is owed, everything is settled. If not, the app asks a mismatch question with choices: [Discount ₹X] [Keep ₹X due] [Edit]. |
| Possible duplicate | Same customer, amount and intent within 10 minutes: "Looks like a repeat. Add again?" |
| Spoken and webhook record of the same payment | Handled in reconciliation step T3 (section 6.6). |
| Reversal | Creates a reversal entry linked to the original. The original is marked void. Settlements are undone the same way. |

### 5.5 GST tagging (optional, per merchant)

- **On only when** `merchants.gst_registered` is true and a valid GSTIN is saved.
- **Rates come from a config table**, `gst_rates(rate_bp, effective_from, effective_to)`, never from code.
  - Current slabs: 0, 5, 18 and 40%, under GST 2.0, effective 22 Sep 2025.
  - 12% and 28% are valid only for entries dated before that.
  - The special 3% and 0.25% rates can be added to the config.
  - So a spoken "12% GST" on a current entry gets the question: "12% was removed. 5% or 18%?"
- **Inclusive vs exclusive:**
  - "15,000 plus GST" means tax is added on top.
  - "GST milake 15,000" means the tax is inside 15,000: taxable value = round(total × 10000 / (10000 + rate in basis points)).
- **CGST+SGST or IGST:**
  - Compare the merchant's state (first 2 digits of its GSTIN) with the place of supply (the customer's GSTIN, or a stated state).
  - Same state: CGST and SGST. Different states: IGST.
  - If the customer's state is unknown, default to same-state and show a flag.
- **Paise maths:**
  - tax = round-half-up(taxable × rate / 10000)
  - CGST = floor(tax / 2), SGST = tax − CGST
  - Rule: taxable + taxes = entry amount.
- **GSTIN check, offline:** the format is 2-digit state code + PAN + entity code + "Z" + checksum (mod-36), and the state code is checked against a table.
- **HSN:**
  - A spoken or typed code of 4, 6 or 8 digits.
  - B2B invoices need 4 digits when turnover is up to ₹5 crore, and 6 above that.
  - The app checks the length only; there is no lookup service in the hackathon.
- **Disclaimer:** this records tax details for the merchant's books. It is **not** a GST tax invoice or an e-invoice (IRN) generator.

### 5.6 Data model (Postgres, Supabase Mumbai)

**Who owes whom (sign convention):**

- A customer/vendor's `balance_paise` **> 0** means they owe the merchant ("Lena hai"). **< 0** means the merchant owes them ("Dena hai").
- Each entry has a positive `amount_paise` and a signed `balance_effect_paise`.

| Entry type | `balance_effect_paise` | Starting status |
|---|---|---|
| credit_sale | +amount | open |
| payment_received | −amount | posted (and applied to open receivables) |
| purchase_credit | −amount | open |
| payment_made | +amount | posted (and applied to open payables) |
| expense | 0 | posted |
| adjustment (discount/write-off) | ∓amount (towards zero) | posted (applied like a payment) |
| reversal | −(original effect) | posted; original becomes `void` |

**Tables** (pseudo-DDL; every table has `merchant_id`, `created_at`, row-level security by membership):

```sql
merchants            (id uuid pk, name text 1..80, gstin text null /*format+checksum*/, state_code char(2) null,
                      upi_vpa text null, gst_registered bool default false, is_demo bool default false)
merchant_members     (merchant_id, user_id → auth.users, role text check in ('owner','staff'), pk(merchant_id,user_id))

customers_vendors    (id uuid pk, merchant_id, display_name text, kind text check in ('customer','vendor','both'),
                      aliases text[], role_tags text[],                 -- e.g. {'transport'}, {'distributor'}
                      phone_e164 text null check ('^\+91[6-9][0-9]{9}$'), gstin text null, state_code char(2) null,
                      upi_vpa text null, payout_beneficiary_ref text null,  -- token from the payment provider; never a raw account number
                      beneficiary_changed_at timestamptz null,           -- cooling-off period before first payout
                      reminder_consent bool default false,
                      balance_paise bigint not null default 0, version bigint not null default 1,
                      unique (merchant_id, lower(display_name)))

ledger_entries       (id uuid pk /* = request id, so a retried save can't double-post */, merchant_id, party_id null,
                      entry_type text, amount_paise bigint check (amount_paise between 1 and 1000000000),
                      balance_effect_paise bigint, balance_after_paise bigint null,
                      status text check in ('open','partially_settled','settled','posted','void'),
                      method text null, occurred_on date, description text ≤120, item_note text null, quantity_text text null,
                      utr text null, reference text null, payment_request_id null, payout_id null,
                      reverses_entry_id uuid null unique, source text check in ('voice','manual','webhook','simulation'),
                      created_by uuid null,
                      unique (merchant_id, utr) where utr is not null)

due_dates            (id, merchant_id, entry_id → ledger_entries, due_on date, amount_paise,
                      status text check in ('pending','paid','overdue','waived'),
                      next_reminder_on date null, reminder_count int default 0, last_reminded_at timestamptz null)

tax_metadata         (entry_id pk → ledger_entries, treatment text check in ('intra_state','inter_state','exempt','nil','non_gst'),
                      rate_bp int, inclusive bool, taxable_paise bigint, cgst_paise bigint, sgst_paise bigint, igst_paise bigint,
                      hsn_code text null check ('^[0-9]{4}([0-9]{2}){0,2}$'), place_of_supply char(2) null,
                      check (taxable_paise + cgst_paise + sgst_paise + igst_paise = (select amount_paise …)))  -- enforced in the commit function

settlement_allocations (id, merchant_id, payment_entry_id, target_entry_id, amount_paise > 0,
                      unique(payment_entry_id, target_entry_id))
                      -- rules: Σ per target ≤ target amount; Σ per payment ≤ payment amount

payment_requests     (id, merchant_id, party_id, amount_paise, reference_id text unique /* 'KH' + 10 random base32 characters, sent as UPI 'tr' */,
                      public_token text unique /* 128-bit; used by the mock checkout page */,
                      rail text check in ('upi_intent','pa_link','mandate'), provider text, provider_ref text null,
                      upi_uri text, short_url text null,
                      status text check in ('created','shared','paid','partially_paid','expired','cancelled'), expires_at timestamptz)
payment_request_targets (payment_request_id, entry_id, pk(payment_request_id, entry_id))

payment_events       (id, merchant_id null /* until matched */, provider text, provider_event_id text, event_type text,
                      reference_id text null, utr text null, amount_paise bigint null, payer_vpa_masked text null,
                      occurred_at timestamptz, received_at timestamptz,
                      status text check in ('received','applied','suggested','unmatched','duplicate','ignored','failed'),
                      matched_entry_id uuid null,
                      unique (provider, provider_event_id))      -- raw payloads are never stored

payout_batches       (id, merchant_id, total_paise, line_count, status, approved_by, approved_at)
payouts              (id uuid pk /* = the idempotency key sent to the provider */, merchant_id, party_id, batch_id null,
                      amount_paise, mode text check in ('upi','imps','neft','rtgs'), purpose text,
                      beneficiary_snapshot jsonb /* masked */, status text /* section 8.4 */,
                      requested_by, requested_at, approved_by null, approved_at null, approval_factor text null,
                      provider_payout_id null, utr null, failure_reason null, ledger_entry_id null)

mandates             (id, merchant_id, party_id, provider_mandate_id, max_amount_paise, frequency, starts_on, ends_on,
                      category text, status text /* section 8.5 */)
mandate_debits       (id, mandate_id, amount_paise, scheduled_on, pre_debit_notified_at null, needs_customer_approval bool,
                      attempt int, next_retry_at null, status text, ledger_entry_id null)

gst_rates            (rate_bp int, label text, effective_from date, effective_to date null)          -- config
payment_rules        (key text pk, value jsonb)  -- AFA limits, payout caps, cooling-off hours, reminder schedule
audit_log            (id bigserial, merchant_id, actor uuid null, actor_kind text check in ('user','webhook','cron','demo'),
                      action text, subject_table text, subject_id uuid, at timestamptz, details jsonb /* no personal data */)
                      -- append-only: update and delete are revoked
```

**Running balances:**

- `customers_vendors.balance_paise` and `ledger_entries.balance_after_paise` are written in the **same transaction** that inserts the entry.
- That transaction only succeeds if the customer/vendor's `version` hasn't changed since the preview (a compare-and-swap check).
- A check view recalculates Σ `balance_effect_paise` per customer/vendor. Tests and a daily job assert it equals the stored balance. This is the same "saved values must be reproducible" rule the personal ledger uses today.

**Access control (row-level security):**

- Members can read only their merchant's rows.
- Nobody writes tables directly. All writes go through `commit_khata_entries(...)`.
  - A user session calls it as a security-definer function that checks membership.
  - The webhook and daily-job handlers call it with the service role (decision 7).

### 5.7 Save path: JavaScript calculates, Postgres enforces

1. The browser builds the draft with the pure `khata-domain.js`: balance effects, allocations (oldest due first, or the entries tied to the payment request), statuses, and tax split. The preview shows exactly that.
2. **Good to go** sends `POST /api/khata` with `action=commit`, the draft, and the expected customer/vendor versions.
3. The server runs the **same module** again, then calls `commit_khata_entries` once. That function:
   - checks the versions;
   - recalculates `balance_after` itself, without trusting the client;
   - enforces that allocations never exceed their amounts;
   - inserts entries, allocations, tax and due rows plus the audit log;
   - is safe to retry: the same request id gives the same result.
4. **If something changed in between** (for example a payment webhook landed after the preview), the server returns 409 with fresh state. The browser re-previews: "Balance changed since preview. Review again." This matches today's "stale snapshot blocks save" rule.
5. **Webhooks and the daily job use the same server path**, retrying up to 3 times on a version conflict.
6. `LocalKhataStore` runs the same steps 1–4 against a JSON snapshot in localStorage. It is used for credential-free Docker and as the offline stage backup.

### 5.8 Due dates and reminders

- **Daily job:** a Vercel cron at 09:00 IST (`30 3 * * *` UTC). It marks entries due in 2 days, due today, and overdue (1 and 7 days), and sets `next_reminder_on`.
- **Reminders are links the merchant opens and sends:**
  - WhatsApp: `https://wa.me/91XXXXXXXXXX?text=…`
  - SMS: `sms:+91…?body=…`
  - The merchant taps once; WhatsApp opens with the message filled in, and the merchant presses Send.
  - No API keys, no template approval, and nothing is sent automatically.
- **Example message (Hinglish/English template):** "Namaste Sharma Traders, ₹15,000 ka bhugtan 23 Dec tak baaki hai. Pay karein: <link>. — <Merchant>". Numbers are filled in only from the ledger, never by the LLM.
- **Future automatic sending:**
  - WhatsApp needs the WhatsApp Business Platform with pre-approved utility templates and customer opt-in (`reminder_consent`).
  - SMS needs TRAI DLT-registered templates and a sender ID.
  - Both are out of hackathon scope. They plug into a `ReminderChannel` interface.

---

## 6. Settlement and collection on Indian payment rails

### 6.1 What each rail can actually do

| Rail | How money moves | Webhook to us? | Use in this design |
|---|---|---|---|
| UPI link or static QR (`upi://pay?pa=&pn=&am=&cu=INR&tn=&tr=`) | Customer's UPI app → merchant's bank, directly | **No** | Zero-setup collection. Settled by voice ("aa gaye") or later bank-statement import. `tr` is mostly honoured only for merchant VPAs. |
| Payment-aggregator dynamic QR or payment link (Razorpay / Cashfree / Setu style) | Customer → PA → merchant's account | **Yes, signed** | Automatic reconciliation. **Mocked for the hackathon.** |
| UPI collect request | P2P collect ended 1 Oct 2025; merchant collect still exists through a PA | Through the PA | Never build P2P collect. Use links or QR. |
| UPI AutoPay / e-mandate | Customer approves once with their UPI PIN; later debits run on schedule | Yes | Recurring B2B or subscription collection (section 6.4). |
| Payouts API (UPI / IMPS / NEFT / RTGS) | From the merchant's business current account through a regulated partner | Yes | Vendor payouts after two-step approval (section 6.5). **Mocked.** |

### 6.2 Payment rail adapter

```js
// lib/payments/rail.js. Hackathon: PAYMENT_PROVIDER=mock. Real adapters are stubs and refuse to load unless explicitly enabled.
createPaymentLink({ requestId, amountPaise, referenceId, partyName, expiresAt }) → { providerRef, shortUrl, upiUri, qrPayload }
verifyWebhook(rawBody, headers) → boolean        // HMAC-SHA256 of the raw body; timestamp tolerance 5 minutes
parseEvent(rawBody) → NormalizedEvent
createPayout({ payoutId, amountPaise, mode, beneficiaryRef, purpose })  // payoutId doubles as the idempotency key
getPayout(providerPayoutId)
createMandate(...) / scheduleDebit(...)           // stretch

NormalizedEvent = { provider, eventId, type, referenceId, utr, amountPaise, payerVpaMasked, occurredAt }
type ∈ payment.captured | payment.failed | link.paid | link.expired | refund.processed |
       payout.processed | payout.failed | payout.reversed |
       mandate.authorized | mandate.revoked | mandate.debit_success | mandate.debit_failed
```

The **mock adapter** is complete:

- It issues links pointing to the app's own `/pay/?t=<public_token>` checkout page.
- It signs its webhooks with `MOCK_WEBHOOK_SECRET` and delivers them through the **real** webhook handler.
- Its payouts move through `processing → processed` (or a chosen failure) after a short delay.
- Simulated UTRs are labelled `SIM…`, so they can never be mistaken for real ones.

### 6.3 Collecting udhaar (receivables)

```
credit_sale committed ──(preview toggle "Send pay link")──▶ payment_request (reference_id KH…)
    ▶ link + QR (+ plain upi:// link if the merchant has a VPA)
    ▶ reminder link (WhatsApp / SMS)
    ▶ customer pays ─▶ PA webhook ─▶ verify ─▶ reconcile (6.6) ─▶ allocate ─▶ entry SETTLED
    ▶ Realtime ─▶ the merchant's screen updates live ─▶ optional "thank you" message link
```

- **Partial payment:** the request becomes `partially_paid`, entries become `partially_settled`, and the remaining due amount is reduced.
- **Overpayment:** the extra becomes an **advance**, a negative balance shown as "Advance ₹X".
- **Expired link:** the request becomes `expired`; the udhaar entry is unchanged.

### 6.4 UPI AutoPay / e-mandate (stretch; mocked lifecycle)

- **Fit:** mandates suit *recurring* collections such as monthly supply contracts, rent, or service retainers. One-off udhaar is better collected with a link.
- **Limits, per RBI's Digital Payments E-mandate Framework 2026** (stored in `payment_rules`, not code):
  - The first transaction and the mandate registration always need AFA (the customer's UPI PIN).
  - Later debits up to **₹15,000** can run without AFA.
  - **₹1,00,000** applies only to mutual-fund subscriptions, insurance premiums and credit-card bill payments. Typical MSME B2B collections **don't qualify**.
- **What the app does with that:**
  - `requiresAfa(amount, category)` sets `needs_customer_approval` on any debit above the allowed limit.
  - Such debits are never run silently. The daily job sends a payment link instead.
- **Pre-debit notice:** the issuer or PA sends it at least 24 hours before each debit (merchant name, amount, date, mandate reference). We schedule the debit for at least 24 hours after notice and record `pre_debit_notified_at`.
- **Retries:** provider-defined and bounded. Never after the mandate ends, and never without the provider's notice.

### 6.5 Vendor payouts and two-step human approval

1. **Step 1, make (voice):** "Distributor ko 25,000 settle karna hai" → preview "Pay ₹25,000 (pachchees hazaar) to ABC Distributors · IMPS · A/c ••4321". **Good to go only queues it** (`pending_approval`). No money moves.
2. **Step 2, approve (never by voice):**
   - The merchant opens the **Payouts** screen and taps "Approve & send". This needs:
     - owner role;
     - a fresh check of identity: a WebAuthn passkey, or the app PIN for the demo (decision 10);
     - amount shown in figures and words.
   - A spoken "approve payout" is rejected with an explanation. Spoken confirmation is not a second factor; it can be replayed or spoofed.
3. **Fraud controls:**
   - Bank/UPI details come **only** from the saved vendor record; voice can never add or change them.
   - New or changed bank details need manual entry plus a cooling-off period (`payment_rules.beneficiary_cooloff_hours`, e.g. 24). For real rails, add a penny-drop verification.
   - A per-merchant daily payout cap, and optional two-person approval (approver ≠ requester) above a threshold.
4. **Execution:**
   - The server calls the rail with the payout id as the idempotency key.
   - The rail is chosen by amount, within the configured limits (UPI ≤ ₹1 lakh, IMPS ≤ ₹5 lakh, NEFT, RTGS ≥ ₹2 lakh).
   - On `payout.processed`, a `payment_made` entry is created automatically and applied to the vendor's open payables.
   - On `failed` or `reversed`, the payout status changes, there is no ledger effect (or a reversal entry), and the merchant is notified.
5. **Batch settlement:**
   - "Aaj saare distributors ko settle karo" builds a batch from open payables due by today.
   - One approval covers the whole batch, with every line visible.
   - Lines run one by one, each with its own idempotency key. A failed line doesn't block the others.

### 6.6 Automatic reconciliation engine

```
POST /api/webhooks/:provider
  1. Read the raw body → verifyWebhook (HMAC, timestamp ±5 min) → reject with 401 if invalid
  2. Insert into payment_events (unique provider + event id) → if already there: duplicate, return 200
  3. Match, using the pure reconcile.js (also runs in the browser for the offline demo):
     T1  reference_id → payment_request / payout / mandate_debit      → APPLY automatically
     T2  UTR already recorded                                         → DUPLICATE, no-op
     T3  a spoken payment_received twin (same customer and amount,
         no UTR yet, within 48 hours)                                 → ATTACH the UTR to it; no new entry
     T4  heuristic: exactly one customer whose VPA matches the payer, or
         amount = their exact outstanding balance                     → SUGGESTED (merchant taps to accept)
     T5  nothing matched                                              → UNMATCHED → "Unidentified receipts" inbox
  4. APPLY = commit_khata_entries (payment_received + allocations), with version check and retry
  5. Return 200 within the provider's timeout. Processing is synchronous and safe to repeat; provider retries cover failures.
```

- **Allocation:** first to the entries tied to the payment request, then oldest due date first, then oldest entry.
- **Events out of order:** a later `failed` or `refund` for an already-applied payment creates a reversal entry. Status never goes backwards silently.
- **Payment before the entry exists** (customer paid a static QR before the merchant logged the udhaar): the payment lands as UNMATCHED. When the merchant later logs the udhaar, T4 offers it as a suggestion.
- **UTR:** the 12-digit UPI reference number. It is stored masked in logs and unique per merchant.

---

## 7. Dual-mode UX

- **Mode switcher:**
  - A two-option control in the header: **Personal | Business**.
  - Also by voice ("business mode").
  - Remembered per device.
  - Blocked while a draft is open (existing rule).
  - The same **Hold to speak** button serves both modes. Placeholder text and example chips change per mode.
- **Business screens:**
  - **Khata (home):** two totals, *Lena hai* (green) and *Dena hai* (red). Customers/vendors sorted by overdue, then due soon, each with a balance and due-date chip.
  - **Customer/vendor ledger:** a running-balance timeline. Actions: Remind, Collect (QR/link), Record payment, **Simulate payment** (demo only).
  - **Payouts:** the queue, approvals, and batch.
  - **Aaj Ka Hisaab.**
  - **Unidentified receipts:** suggestions with one-tap assignment.

Preview cards (same shell and confirmation tickets as Personal):

```
┌ Udhaar diya · Sharma Traders ─────────── ₹15,000 ┐   ┌ Jama · Ramesh ─────────────────── ₹4,500 ┐
│ pandrah hazaar · maal                            │   │ UPI · "purana hisaab clear"              │
│ Due 23 Dec 2026 (15 din)                         │   │ Ramesh owed ₹5,200 → ₹700 still due      │
│ Balance after: ₹47,000 lena hai                  │   │ [Discount ₹700] [Keep ₹700 due] [Edit]   │
│ ☑ Send pay link on WhatsApp                      │   └──────────────────────────────────────────┘
│ [ Good to go ]                    Edit details   │   ┌ Payout queued · ABC Distributors ─ ₹25,000 ┐
└──────────────────────────────────────────────────┘   │ Needs approval in Payouts (PIN/passkey)    │
                                                       └────────────────────────────────────────────┘
```

### 7.1 Live demo simulation mode

- **"Simulate incoming UPI" button** on any open udhaar entry, plus a demo console drawer with presets: full payment, partial payment, duplicate webhook, unknown payer, payout failure.
- **Server-backed path:**
  - `POST /api/demo` with `action=simulate` builds a provider-shaped payload and signs it with the mock secret.
  - It sends the payload through the **same** `/api/webhooks/mock` handler, so reconciliation, the database, and Realtime run for real.
  - The judges watch the entry change from **Open** to **Settled**, the balance count down, and a toast: "₹15,000 received · UTR SIM4821… (simulated)".
- **Scan with a phone:**
  - The pay-link QR opens the mock checkout page (`/pay/?t=…`) on a judge's phone.
  - Tapping **Pay (simulated)** calls `POST /api/demo` with `action=mock-pay` and the payment request's unguessable token. The mock provider then sends the signed webhook.
  - The laptop updates live through Realtime.
- **Offline path:** `LocalKhataStore` and the browser copy of `reconcile.js` run the same matching and allocation with no network. The button still works if venue Wi-Fi fails.
- **Safety gates:**
  - Requires `DEMO_MODE=1` **and** `merchants.is_demo`.
  - A visible **SIMULATED** label everywhere.
  - Simulated UTRs start with `SIM`.
  - Rate limits on `simulate` and `mock-pay`.
  - Mock-pay tokens expire with the link.

### 7.2 Aaj Ka Hisaab

- **Trigger:** "Aaj kitna udhaar baaki hai aur kitna settle hua?" is a `summary_query`. The rule parser handles it with no AI call.
- **Numbers:** the `khata_summary(merchant, day IST)` function (or the local equivalent) returns:
  - udhaar given today;
  - received today by method;
  - amount and count settled today;
  - expenses today;
  - payouts processed today;
  - net cash in hand today;
  - total receivable, total payable;
  - overdue amount and count;
  - due in the next 7 days.
- **Display:** a visual card plus a sentence from a fixed template in the user's language, for example: "Aaj ₹19,500 udhaar diya, ₹4,500 wapas aaye (UPI). ₹4,500 settle hua. Kul baaki ₹1,24,000; 3 payment overdue." **No LLM produces numbers.**
- **Spoken version:** an optional "Speak summary" button (`SpeechSynthesis`, hi-IN/en-IN voice). Pending decision 8, because read-aloud is disabled today.

### 7.3 Demo script (about 3 minutes)

1. **Personal:** "Split 850 for Uber—I paid, Amit owes 500, and Neha owes the rest" → exact-split preview → Good to go.
2. **Switch to Business:** "Sharma Traders ko 15,000 ka maal udhaar diya, 15 din baad due" → preview with due date and amount in words → Good to go with "Send pay link" → WhatsApp message and QR appear.
3. **A judge scans the QR** → mock checkout → Pay. Backup: the Simulate button. The entry settles live.
4. "Distributor ko 25,000 settle karna hai" → queued → approve with PIN → simulated payout processed → vendor ledger updates.
5. "Aaj kitna udhaar baaki hai aur kitna settle hua?" → Aaj Ka Hisaab card.

---

## 8. State machines

### 8.1 Voice turn (shared by both modes)

| From | Event | To |
|---|---|---|
| idle | hold | capturing |
| capturing | release, with words | transcribed (low confidence → transcript-review gate) |
| transcribed | rule parser complete | resolving |
| transcribed | rule parser incomplete | interpreting (AI) → resolving, or fallback to the rule parser's question |
| resolving | a field is missing or ambiguous | clarifying (one question, tap choices) → resolving |
| resolving | complete | previewing (a new confirmation ticket) |
| previewing | edit | editing → "Update preview" → previewing (new ticket) |
| previewing | Good to go or exact phrase | committing |
| committing | success | committed (Personal: saved; Business: saved, or **queued** for a payout) |
| committing | 409 conflict | previewing (refreshed; "Balance changed since preview") |
| committing | failure | previewing (draft kept) |
| any | cancel, close, hidden tab, mode switch | cancelled (stale tickets ignored) |

### 8.2 Khata entry

`open → partially_settled → settled` when allocations reach the full amount. `posted` is for payments and expenses. Any entry can become `void` via a reversal; settlements are undone the same way.

### 8.3 Payment request

`created → shared` (reminder link opened) `→ paid | partially_paid | expired | cancelled`.

### 8.4 Payout

`draft → pending_approval → approved → processing → processed | failed | reversed`.

- `cancelled` is allowed before `approved`.
- `processed` creates the `payment_made` entry.
- Only the approve step can leave `pending_approval`, and it needs re-authentication.

### 8.5 Mandate and debits

- **Mandate:** `created → authorized → (paused ⇄ authorized) → revoked | expired`.
- **Each debit:** `scheduled → notified (≥24h) → executing → success | failed → retry_scheduled (bounded) | abandoned`.
- `needs_customer_approval` sends a debit to a payment link instead of executing.

### 8.6 Payment event

`received → applied | duplicate | suggested | unmatched | ignored | failed`.

- `suggested` becomes `applied` only when the merchant taps to accept.
- `unmatched` becomes `applied` when the merchant assigns it.

---

## 9. API routes

Routes are consolidated into a few function files to stay within the Vercel plan's function limits. [server.mjs](../server.mjs) gets a small shared route table (`lib/router.js`) so the Docker/local build serves the same handlers.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET / POST | `/api/interpret` | guest login + quota (existing) | Body gains `mode`; the server picks `voice_command` or `khata_command`. |
| POST | `/api/khata?action=commit` | login + membership | Save Khata entries (version check, safe to retry). |
| POST | `/api/khata?action=reverse` | login + membership | Preview-confirmed reversal. |
| POST | `/api/khata?action=link` | login + membership | Create a payment request: link/QR, `upi://` link, reference id. |
| POST | `/api/khata?action=payout` | login + membership | Queue a payout (`pending_approval`). |
| POST | `/api/khata?action=approve` | login + **owner** + passkey/PIN check | Approve a payout or batch and send it to the rail. |
| POST | `/api/khata?action=cancel-payout` | login + membership | Cancel before approval. |
| POST | `/api/khata?action=mandate` | login + owner | (Stretch) Create a mandate draft. |
| POST | `/api/webhooks/:provider` | **HMAC signature**, no login | Signed webhook intake → reconcile → apply. |
| POST | `/api/demo?action=simulate` | `DEMO_MODE` + login + demo merchant | Build and sign a mock event and send it through the webhook handler. |
| POST | `/api/demo?action=mock-pay` | `DEMO_MODE` + payment request `public_token` | Mock checkout "Pay" from a judge's phone. |
| GET | `/api/cron` | `Authorization: Bearer CRON_SECRET` | Daily: due states, reminder schedule, link expiry, mandate notices. |
| — | Supabase reads with row-level security, the `khata_summary` function, Realtime on `ledger_entries` / `payment_events` / `payouts` | login | All reads go straight to the database. |

Every POST keeps the existing same-origin check and the 16 KB body limit. Logging keeps the existing rule: request id, status, stage, elapsed time only. **No** amounts, names, VPAs, UTRs, phone numbers or GSTINs.

---

## 10. File structure

`NEW` = file to create. `MOD` = existing file to modify. Pillar 1 files are listed in [SMART_SPLIT_PLAN.md](SMART_SPLIT_PLAN.md).

```
api/
  interpret.js               MOD  mode-aware
  khata.js                   NEW  commit | reverse | link | payout | approve | cancel-payout | mandate
  webhooks/[provider].js     NEW  signed webhook intake
  demo.js                    NEW  simulate | mock-pay (DEMO_MODE only)
  cron.js                    NEW  daily due/reminder/expiry/mandate-notice job
lib/
  router.js                  NEW  route table shared by server.mjs and the Vercel files
  groq.js                    MOD  schema registry: voice_command + khata_command, Khata prompt
  interpret-endpoint.js      MOD  mode, leaner login check, stage timings
  supabase-server.js         NEW  fetch-based database client (user login or service role; server only)
  khata/commit.js            NEW  load → calculate with the shared domain → commit function with retry
  khata/payouts.js           NEW  payout states, approval check, limits, batches
  khata/mandates.js          NEW  (stretch) mandate and debit scheduler with AFA rules
  payments/rail.js           NEW  adapter interface + registry (refuses real adapters unless enabled)
  payments/mock.js           NEW  full mock provider: links, signed webhooks, payouts, mandates
  payments/razorpay.js       NEW  disabled stub documenting the field mapping
  payments/cashfree.js       NEW  disabled stub documenting the field mapping
  webhooks.js                NEW  verify → store event → normalise → reconcile → apply
public/
  mode.js                    NEW  mode state, mode-pack registry, flow factory
  app.js                     MOD  mode switcher; hands Business screens to khata/khata-ui.js
  index.html, styles.css     MOD  switcher, Business screens, demo console, preview variants
  ai-client.js, ai-runner.js MOD  pass mode and context per mode
  numbers.js, language.js    MOD  SMB number words (hazaar, lakh/lac, peti, khokha), method words
  pay/index.html, pay.js     NEW  mock checkout page (phone; demo only)
  vendor/qr.js               NEW  pinned QR encoder bundled locally (page security rules forbid CDN scripts)
  khata/
    khata-flow.js            NEW  Business conversation state machine (same ticket/confirmation rules)
    khata-parse.js           NEW  rule-based Hinglish fast path (ko/se + diya/liya/aaye + dena hai)
    khata-fields.js          NEW  khata_command schema + words-appear validator (shared with server)
    khata-domain.js          NEW  pure: balance effects, allocations, statuses, reversals, advances
    reconcile.js             NEW  pure: matching tiers T1–T5 (shared with server)
    gst.js                   NEW  pure: rate config, inclusive/exclusive, CGST/SGST/IGST, GSTIN checksum, HSN
    due-dates.js             NEW  pure: Hinglish due phrases → IST dates
    upi.js                   NEW  upi:// builder, VPA check, reference ids
    reminders.js             NEW  wa.me / sms: links, message templates (en / hi / Hinglish)
    summary.js               NEW  Aaj Ka Hisaab view data and template sentences
    khata-store.js           NEW  LocalKhataStore + CloudKhataStore behind one interface
    khata-ui.js              NEW  Khata, customer/vendor ledger, Payouts, Receipts inbox, Summary renderers
supabase/migrations/
  <ts>_khata_core.sql        NEW  merchants, members, customers_vendors, ledger_entries, due_dates,
                                  tax_metadata, settlement_allocations, audit_log, row-level security
  <ts>_khata_rpc.sql         NEW  commit_khata_entries (version check), khata_summary, balance check view
  <ts>_khata_payments.sql    NEW  payment_requests (+targets), payment_events, payouts (+batches),
                                  mandates, mandate_debits, gst_rates, payment_rules
  <ts>_ai_usage_scopes.sql   NEW  mode-aware quota scopes; demo-day limits (decision 4)
supabase/tests/              NEW  khata_rls.sql, khata_cas.sql
test/                        NEW  khata-parse, khata-domain, gst, due-dates, upi, reminders, reconcile,
                                  webhooks (signature/duplicates/out-of-order), payouts (approval gate),
                                  khata-flow (end-to-end with mocked Groq), demo-sim, mode-switch
vercel.json                  MOD  crons, page security rules allow wss Supabase (Realtime), function limits
scripts/check.mjs, build.mjs MOD  reject new secret names in the build output; copy public/ subfolders
docs/                        NEW  KHATA.md, PAYMENTS.md, DEMO_SCRIPT.md; MOD AGENTS.md, BUILD_LOG.md, README.md
```

---

## 11. Security, privacy and compliance

- **Money:**
  - The app never holds funds.
  - Only the mock rail runs in the hackathon.
  - Real rails need a KYC'd business current account and a regulated PA or bank partner, and stay disabled by default.
- **Secrets:**
  - `SUPABASE_SERVICE_ROLE_KEY`, `MOCK_WEBHOOK_SECRET`, `CRON_SECRET` and provider keys live in the server environment only.
  - The build already rejects secret keys and will be extended to these names.
- **Webhooks:**
  - The HMAC is checked on the raw body, with a timestamp tolerance.
  - Duplicate events are ignored.
  - Only minimal fields are stored, with masked VPAs. No raw payloads.
- **Voice limits:**
  - Voice can't approve payouts or add bank details.
  - Cooling-off period for new bank details, daily caps, optional two-person approval.
- **Personal data:**
  - Customer phone numbers, VPAs and GSTINs are personal data under India's DPDP Act 2023 and its 2025 Rules.
  - Needs a notice and consent at capture, purpose limitation, deletion on request, and storage in Mumbai.
  - The demo uses fictional data only.
- **Messaging:** no automatic WhatsApp or SMS without approved templates, opt-in, or DLT registration. The hackathon uses links the merchant opens and sends.
- **Tax:** the app records GST details only. It does not issue invoices or e-invoices.
- **Page security rules (CSP):**
  - Allow `wss://<project>.supabase.co` for Realtime.
  - No third-party scripts; the QR library is bundled locally.
  - `upi:`, `wa.me` and `sms:` are navigations, which the existing rules already permit.
- **Abuse:** rate limits on `/api/demo`, mock-pay and AI quota scopes.

## 12. Testing strategy

- **Pure-module unit tests:**
  - `khata-domain`, `gst`, `due-dates`, `reconcile`, `upi`, `reminders`, `khata-parse`, `khata-fields`.
  - Randomised checks that balances = Σ effects and that allocations never exceed their amounts.
- **Flow tests:** both modes, with mocked Groq responses. Covers the four Hinglish example sentences, the clarifications, and confirmation tickets.
- **Webhook contract tests:**
  - Provider-shaped fixtures.
  - Bad signature, duplicate event, out-of-order events, payment before the entry exists, a spoken entry plus a webhook for the same payment.
- **Payout tests:** voice can't approve, re-authentication is required, cooling-off applies, a retry after a timeout doesn't double-pay, partial batch failure.
- **Database tests:** row-level-security isolation between two merchants; version-conflict behaviour.
- **Existing suite:** all 191 tests stay passing at every milestone.
- **Manual stage rehearsal:** recorded separately, as AGENTS.md requires.

## 13. Build phases

**How every phase runs:**

- Own commit (or branch).
- `npm test` stays passing; the 191 existing tests are never weakened, only deliberately updated where behaviour changes.
- A BUILD_LOG entry recording what was actually checked.
- At the end of each phase, development stops. I show the results (test output plus a short walkthrough in the browser preview) and wait for the owner's go-ahead.

**Sizes** are relative: S = small, M = medium, L = large.

**Cut line:**

- Phases 0–6 plus Phase 10 are the minimum complete demo.
- Phases 7–9 are strong additions.
- Phase 11 is stretch.
- Phase 10 always happens, even if 7–9 are cut.

| Phase | Name | Size | Network? | Old ids |
|---|---|---|---|---|
| 0 | Foundation | S | — | S0 |
| 1 | Shared voice core & mode switch | M | no | S1 |
| 2 | Personal split calculator | L | no | A1, A2 |
| 3 | Khata engine (browser-only) | M | no | B1 |
| 4 | Voice Khata + Business screens + Aaj Ka Hisaab | L | no (AI optional) | B2, B3 |
| 5 | Collections & live auto-settlement (**demo centrepiece**) | L | no | B4, B5 |
| 6 | Payouts with two-step approval | M | no | B6 |
| 7 | GST tagging | S–M | no | B8 |
| 8 | Personal polish + Groq schema v2 | M | AI | A3, A4 |
| 9 | Server-backed Khata & phone-scan payments | L | **yes** | B7 |
| 10 | Speed, hardening & rehearsal | M | yes | S2 |
| 11 | Stretch: mandates, reminder job, Whisper | — | — | B9 |

### Phase 0: Foundation
- **Build:**
  - Connect the workspace to the GitHub repo. The extracted zip matched `main` at commit `31ed3ca`.
  - Record the approved section 14 decisions in AGENTS.md and BUILD_LOG.md.
  - Add `DEMO_MODE` and `PAYMENT_PROVIDER=mock` to `.env.example`.
- **Done when:** the baseline commit passes 191/191 tests, and AGENTS.md reflects the new scope.
- **Needs from owner:**
  - Sign-off on section 14.
  - Whether to connect the GitHub remote or stay local.
  - The event date, so phases can be mapped to days.

### Phase 1: Shared voice core & mode switch
- **Build:**
  - `mode.js` with the mode-pack registry.
  - The header switcher, plus the "business mode" / "personal mode" voice commands.
  - `/api/interpret` takes `mode`; the server keeps a schema registry.
  - `numbers.js`:
    - business number words: hazaar, lakh/lac, peti, khokha, "15k", "/-", "bucks";
    - payment-method words;
    - a role-aware `amountsIn()`.
  - `name-match.js`: honorifics, aliases, sound-alike suggestions.
- **Done when:** Personal behaves exactly as before. Business mode opens an empty Khata screen. Number and name tests pass.
- **You'll see:** the Personal | Business toggle working by tap and by voice.

### Phase 2: Personal split calculator
- **Build:**
  - `split-engine.js`: exact, percent, shares, "the rest", tip/tax; paise rounding.
  - Saved-data version 3 in `domain.js`; versions 1 and 2 still load.
  - `expense-batch.js` accepts non-equal splits.
  - `conversation.js` grammar for owes, the rest, except, %, shares and tip, plus the amounts-don't-add-up questions.
  - Update the 7 equal-only tests.
- **Done when:**
  - Both Personal example sentences give correct previews by typing or voice, with no AI.
  - Save → reload → shares re-check correctly.
  - Old ledgers still open.
- **You'll see:** "Split 850 for Uber…" → Amit ₹500, Neha ₹350 → saved.

### Phase 3: Khata engine (browser-only)
- **Build:**
  - `khata-domain.js`: balance effects, allocation oldest-due-first, statuses, reversals, advances.
  - `due-dates.js`.
  - `LocalKhataStore` with the version check.
  - `summary.js` numbers.
  - A seeded fictional demo merchant with customers and vendors.
- **Done when:** randomised tests prove balances equal the sum of entries and allocations never exceed amounts.
- **You'll see:** Khata home with *Lena hai / Dena hai* totals from the seeded data.

### Phase 4: Voice Khata + Business screens + Aaj Ka Hisaab
- **Build:**
  - `khata-parse.js`: ko/se + diya/liya/aaye + "dena hai", with the tense rules.
  - `khata_command` schema, validator and Groq prompt.
  - `KhataFlow` with the same confirmation rules as Personal.
  - Preview cards with the amount in words.
  - Customer/vendor resolution: aliases, role tags, "New customer".
  - The "hisaab clear" mismatch question and the duplicate warning.
  - Customer/vendor ledger screen and the Aaj Ka Hisaab card.
- **Done when:** the four Hinglish example sentences and "Aaj kitna udhaar baaki hai…" work by voice and typing, with AI on and off.
- **You'll see:** the complete Khata voice flow.

### Phase 5: Collections & live auto-settlement (demo centrepiece)
- **Build:**
  - Payment requests.
  - `upi.js` plus a locally bundled QR library.
  - WhatsApp/SMS reminder links.
  - The payment rail interface and the full mock adapter.
  - `reconcile.js` matching tiers T1–T5.
  - The "Simulate incoming UPI" button and demo console (full, partial, duplicate, unknown payer).
  - The animated settle, and the Unidentified receipts inbox.
- **Done when:**
  - Udhaar → pay link → simulate → SETTLED with the correct balance, offline.
  - A duplicate simulation changes nothing.
  - A partial payment leaves the right amount still due.
- **You'll see:** the stage moment, working without internet.

### Phase 6: Payouts with two-step approval
- **Build:**
  - The payout queue from voice, and the Payouts screen.
  - The PIN re-check (demo); spoken "approve" is rejected.
  - Cooling-off period and daily cap.
  - Mock execution states; `processed` creates a `payment_made` entry.
  - Batch settle.
- **Done when:** tests prove voice can't approve, a retry can't pay twice, and failed payouts leave the ledger unchanged.
- **You'll see:** "Distributor ko 25,000 settle karna hai" → queued → PIN → processed → vendor ledger updated.

### Phase 7: GST tagging
- **Build:**
  - `gst.js`:
    - config rates (0/5/18/40, with legacy 12% for older entries);
    - inclusive and exclusive amounts;
    - CGST+SGST versus IGST;
    - GSTIN checksum and HSN length.
  - Merchant GST settings, a GST chip in the preview, and the "12% was removed" question.
- **Done when:** tax always adds back to the entry amount, and GSTIN checksum tests pass.

### Phase 8: Personal polish + Groq schema v2
- **Build:**
  - Preview badges: "said ₹500", "the rest", "assumed".
  - The split editor (Edit details, manual form, multi-expense review).
  - Highlighted words, name-suggestion chips, split-method labels.
  - Groq extraction schema v2 for freer Personal wording.
- **Done when:** a split edited in the editor re-checks and saves exactly like a voice-entered one.

### Phase 9: Server-backed Khata & phone-scan payments
- **Build:**
  - Supabase migrations (core, functions, payments) with row-level-security tests.
  - `lib/router.js`.
  - `/api/khata` saves with the version check.
  - A signed `/api/webhooks/mock`.
  - `/api/demo` (simulate, mock-pay).
  - The mock checkout page at `/pay/`.
  - `CloudKhataStore` with Realtime.
  - The page security update allowing wss.
- **Done when:** scanning the QR on a phone settles the entry on the laptop in real time, and two merchants can't see each other's data.
- **Needs from owner:**
  - Decision 7 (server key).
  - Explicit go-ahead before applying migrations to the live Supabase project or deploying to Vercel.

### Phase 10: Speed, hardening & rehearsal
- **Build:**
  - Remove the duplicate login check; wake the function on press; per-stage timing headers.
  - Best-of-3 transcriptions.
  - The demo-day AI quota (decision 4).
  - Failure drills: no internet, AI down, mic denied, slow Wi-Fi.
  - Docs: README, KHATA.md, PAYMENTS.md, DEMO_SCRIPT.md, BUILD_LOG.
  - A full test run, build, and Docker run.
- **Done when:** timings are measured on the demo laptop and every failure drill passes.
- **Needs from owner:** a rehearsal on the actual demo laptop and browser with a microphone. Real microphone accuracy can't be verified without one.

### Phase 11: Stretch (only if time allows)
- UPI AutoPay mandate lifecycle, mocked: the ₹15,000 no-PIN limit and 24-hour notice.
- The daily due-date reminder job.
- Groq Whisper fallback, only if decision 2 is yes.

## 14. Decisions (approved 2026-12-09: the first, recommended option in each case)

1. **Sound-alike names:** suggest + tap (recommended), or auto-accept a single strong match.
2. **Speech:** browser recognition + best of 3 (recommended), or also add Groq Whisper.
3. **Parsing order:** rule parser first when complete (recommended), or AI first.
4. **AI quota for demo day:** raise the global 100/day and 20/min caps for the event (recommended), or rely on the rule parser.
5. **Out of scope:** per-dish splits, multiple payers, currency conversion, repayment recording (Personal).
6. **Business storage:** browser store first, then server-backed (recommended), or server-backed only.
7. **Service-role key** in the server environment for webhooks and the daily job (required for B7; changes AGENTS.md).
8. **Spoken summary:** opt-in "Speak summary" button, off by default (recommended), or visual only (current AGENTS.md rule).
9. **Real payment provider** for the disabled stubs: Razorpay, Cashfree or Setu. The demo uses the mock either way.
10. **Payout approval factor for the demo:** app PIN (recommended for stage reliability), or a WebAuthn passkey.
11. **Login for real merchants:** phone OTP after the hackathon (recommended), or in scope now.
12. **GST rates:** current GST 2.0 slabs (0/5/18/40), with 12% accepted only for entries dated before 22 Sep 2025 (recommended).
13. **Mode label:** "Business" (recommended) or "Vyapar" (also a well-known app's name).

---

## Sources (checked 2026-12-08)

- RBI, [Digital Payments – E-mandate Framework, 2026](https://www.rbi.org.in/scripts/FS_Notification.aspx?Id=13374): AFA limit ₹15,000; ₹1,00,000 for mutual funds, insurance premiums and credit-card bills; pre-debit notice at least 24 hours ahead. Confirm the final wording against the Master Direction before relying on it for compliance.
- Business Today, [NPCI to end P2P collect requests from 1 October 2025](https://www.businesstoday.in/personal-finance/banking/story/npci-to-tighten-upi-rules-peer-to-peer-collect-feature-to-end-in-october-489244-2025-08-13): merchant collect requests unaffected.
- Business Standard, [GST reforms effective 22 September 2025](https://www.business-standard.com/economy/news/gst-reforms-new-rates-slab-reduction-tax-cuts-exemptions-september-22-125092200171_1.html), and Tally, [New GST rate structure: 5%, 18% and 40%](https://tallysolutions.com/gst/new-gst-rate-structure/). Check item-level rates against official GST Council notifications.
