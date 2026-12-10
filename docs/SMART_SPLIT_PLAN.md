# Voice-to-Transaction & Smart Split Engine — Phase 1 plan

**Status:** approved on 2026-12-09 with the recommended defaults. Built in phases 1, 2 and 8 of the engineering plan.
**Scope:** this is the detailed spec for Pillar 1 (Personal Split). The unified plan, which adds Pillar 2 (Business Khata & Automated Settlement), is [ENGINEERING_PLAN.md](ENGINEERING_PLAN.md).
**Prepared:** 2026-12-08, for the Scaler Whispr competition (Bangalore).
**Baseline:** extracted from `myfingrid-voice-split-main.zip`; `npm test` passed 191 of 191 tests on Node 24 before any change.

## Summary

Most of the pipeline already exists: hold-to-speak capture, a Groq extraction endpoint whose output is checked against the spoken words, a one-question-at-a-time clarification flow, and an editable preview that must be confirmed before saving. The gap is that **only equal splits are supported, and that is built into how expenses are saved.** "Amit owes 500, Neha owes the rest" cannot be stored today.

The core of the work is a new split calculator, a new saved-data version, and a clear division of labour: **the LLM pulls out what was said, the calculator does all the maths, and the user confirms.**

---

## 1. Current architecture audit

| Layer | What it is |
|---|---|
| Frontend | Plain JavaScript modules, no framework. One page ([public/index.html](../public/index.html)) and one controller ([public/app.js](../public/app.js), 621 lines) that builds the DOM directly. |
| State | Variables at the top of `app.js`, plus one `WorkspaceFlow` object (which extends `VoiceFlow`) that tracks where the conversation is. Saving works by pure functions (`commitDraft`, `commitGroup`, `commitExpenseBatch`) that return a new copy of the ledger. |
| Server | [server.mjs](../server.mjs) serves the static files plus `/api/interpret`. The same handler runs as a Vercel function, [api/interpret.js](../api/interpret.js), in the Mumbai region. |
| LLM | [lib/groq.js](../lib/groq.js): Groq `openai/gpt-oss-20b`, strict JSON schema, temperature 0, low reasoning effort, 12-second timeout. |
| Storage | Browser `localStorage` (key `myfingrid-voice-split:v1`). A save only succeeds if the stored data hasn't changed since it was loaded, and browser locks stop two tabs saving at once ([public/storage.js](../public/storage.js)). Optional Supabase backup per anonymous guest; each guest can only read their own rows. |
| Money | Whole paise only, capped at ₹1 crore, dates in IST ([public/domain.js](../public/domain.js)). |
| Tooling | `node:test` (21 test files), GitHub CI, Docker, Vercel. |

### How voice and splitting work today

1. **Capture:** [tap-to-speak.js](../public/tap-to-speak.js) drives [speech.js](../public/speech.js), which uses the browser's built-in speech recognition. It listens in `en-IN` or `hi-IN`, shows words as they arrive until you tap again, and allows up to 90 seconds with 5 automatic restarts. A recognition confidence below 0.65 marks the words as uncertain.
2. **Normalise:** [auto-language.js](../public/auto-language.js) works out English, Hindi or Hinglish from the words, writes Hindi in Latin letters, and turns number words into digits.
3. **Interpret:** [ai-runner.js](../public/ai-runner.js) calls `/api/interpret`. In production that checks the guest login, reserves a quota slot in Supabase, then calls Groq. [ai-fields.js](../public/ai-fields.js) then checks that every name, description and amount the model returned actually appears in the words. Any failure falls back to the rule-based parser in [conversation.js](../public/conversation.js).
4. **Clarify:** `advance()` asks for one missing detail at a time, in this order: group, who's speaking, amount, description, payer, participants, split method, date.
5. **Preview and save:** the user taps "Good to go" (or says "confirm expense"), then `commitDraft` saves and the cloud backup syncs. A command with 2–5 expenses goes through a combined review and saves all or nothing.

### What can be reused unchanged

- Audio and capture: `speech.js`, `hold-to-speak.js`, `capture-review.js`.
- AI request handling: `ai-runner.js` (already cancels stale requests), `ai-client.js`, and the guest-login, quota and logging code in `interpret-endpoint.js`.
- Ledger maths: `balances()` and `simplifyBalances()` already work from each person's stored share, so they handle unequal splits with no change.
- Batch saving: `commitExpenseBatch` already saves everything or nothing.

### Constraints that shape the design

1. **Equal split is built into the saved data.** `validateDraft` always calculates equal shares, and `validateState` rejects any saved expense whose shares differ from an equal split. If an exact split were saved today, the whole ledger would be treated as unreadable. Supporting other split types needs a new saved-data version (3) and a Supabase migration, because the database currently accepts only versions `'1'` and `'2'`.
2. **Two amounts in one sentence are rejected.** `amountIn()` throws "I heard more than one amount", but "850 … Amit owes 500" legitimately contains two. Amount extraction needs to know which number is the total and which belongs to a person.
3. **Equal-only checks live in four places:** the regex in `parseFields`, the regex in `validateInterpretation`, the Groq prompt ("percent, weighted, exclusions, unequal are unsupported"), and `validateBatchDraft`. Seven test files assert this behaviour and will be updated on purpose.
4. **The two target sentences today:**
   - *"I paid 1,200 rupees for dinner at Truffles, split equally between me, Rahul, and Priya"* mostly works. In the sample Flatmates group, "Rahul" matches both Rahul Sharma and Rahul Singh, so the app asks which one.
   - *"Split 850 for Uber—I paid, Amit owes 500, and Neha owes the rest"* fails on both paths. The AI path returns `unsupported`, which leads to "Only equal splits are supported". The rule parser misses the payer (the comma after "paid," breaks it) and pulls the rest of the sentence into the description.
5. **The repo's [AGENTS.md](../AGENTS.md) conflicts with this request in three places:** "V1: equal splits only", "never fuzzy-match unknown people", and no new speech-to-text provider. This plan treats the owner's request as the scope change, keeps the safety intent (name matches are suggested, never applied silently), and records the change in AGENTS.md and the build log as the repo expects.
6. **The AI quota could run out during the event.** The limits are 100 calls per day across everyone, 20 per minute across everyone, and 6 per minute per guest, and failed calls count too. Rehearsals plus judges could use it up, after which every command quietly drops to the rule parser.
7. **A free speed-up.** The server checks the guest login with a separate Supabase call before reserving quota. The quota function already rejects anyone not logged in, so that first call can be removed.
8. **The zip has no git history.** Before Milestone 1, run `git init` and make a baseline commit, or clone the GitHub repo, so each milestone is a reviewable change.

---

## 2. Voice-to-Transaction pipeline design

The rule throughout: **the LLM extracts, the calculator computes, the person confirms.** The model never does arithmetic, never assigns money, and never saves.

```
hold ─▶ browser speech (words shown live) ─▶ release ─▶ final words (+ alternative transcriptions)
  ─▶ normalise (language, number words, currency words)
  ─▶ ① rule parser (instant, works offline) ── complete and unambiguous? ── yes ─▶ draft
                                                 └─ no ─▶ ② Groq extraction ─▶ checks ─▶ draft
  ─▶ name matching (exact → nickname → suggestion) ─▶ split calculator (paise) ─▶ invariant checks
  ─▶ one clarifying question with tap-to-answer choices   or   preview card
  ─▶ Good to go ─▶ save (data version 3) ─▶ cloud backup
```

### 2a. Audio capture and transcription

Keep the browser's built-in speech recognition as the main path. It is free, shows words live, and is already hardened for Safari and Chrome.

- **Choose the best of three:** ask the browser for its top 3 transcriptions (`maxAlternatives = 3`) and pick the one that matches the most group members and contains one valid total. This needs no new provider and helps when "Neha" is heard as "near".
- **Newer Chrome features:** where available, use on-device recognition and hints listing the group's member names. Check for support at runtime and don't depend on them.
- **Typed and Wispr Flow entry:** text dictated or typed into the command box goes through the exact same pipeline. If the event is themed around Wispr Flow, this path is worth showing explicitly.
- **Optional (decision 2):** add Groq Whisper (`whisper-large-v3-turbo`) as a fallback. It would record alongside the browser and be used when the browser returns nothing or low confidence. Whisper's `prompt` can list member names and words like "rupees, Uber, Swiggy" to improve recognition. The cost: audio is sent to a new outside service, which AGENTS.md currently forbids, plus upload time.

### 2b. Intent and entity extraction: schema v2

This extends the current format (a single `expenses` array), so multi-expense commands and "create group plus expense" keep working. It meets Groq's strict-mode rules: every field is required, optional values are `null`, and no extra fields are allowed.

> **As built (Phase 8):** a smaller, additive version shipped. Each expense keeps its earlier fields and gains `shares`: `null`, or up to 20 items of `{nameText, kind: amount|percent|shares|rest, valueText}`. `splitMethod` also accepts `exact`, `percent` and `shares`. Currency, merchant, category and `uncertain` are not in the schema. Exclusions and fractions stay `unsupported` and are left to the rule parser. A reply without `shares` is still accepted and read as `shares: null`. The app checks that every name is in the words, every value was copied from the words, and every spoken number is used exactly once ("each" may reuse one). The rule parser's own split wins whenever it found one.

```jsonc
{
  "kind": "create_group | add_members | expense | unknown",
  "groupName": "string|null", "memberNames": ["string"], "speakerText": "string|null",
  "expenses": [{                                    // 0–5 items
    "sourceText":   "string",                       // exact quote of this expense's words (existing check)
    "amountText":   "string|null",                  // total as spoken, in digits: "1,200"/"1.2k" → "1200"; no arithmetic
    "currency":     "INR|USD|EUR|GBP|AED|OTHER|null",
    "currencyText": "string|null",                  // literal word heard: "rupees", "bucks", "₹"
    "description":  "string|null",                  // "dinner"
    "merchant":     "string|null",                  // "Truffles"
    "category":     "food|transport|groceries|stay|entertainment|utilities|shopping|other|null",
    "payerText":    "string|null",                  // who PAID; "me" for I/maine
    "split": {
      "method": "equal|exact|percent|shares|mixed|unsupported|null",
      "includeEveryone": false,
      "participants": [{                            // null when no one was named
        "nameText":   "string",                     // name exactly as heard, or "me"; the model never corrects names
        "allocation": "equal|exact|percent|shares|remainder",
        "valueText":  "string|null"                 // "500", "40", "2"
      }],
      "excludedTexts": ["string"]                   // "everyone except Rahul"
    },
    "extras": [{ "kind": "tip|tax|service_charge|delivery|discount",
                 "amountText": "string|null", "percentText": "string|null", "includedInTotal": null }],
    "dateText": "string|null",
    "uncertain": [{ "field": "amount|payer|participants|split|description|date|currency", "reason": "string" }]
  }]
}
```

Expected model output for *"Split 850 for Uber—I paid, Amit owes 500, and Neha owes the rest"*:
`amountText:"850"`, `merchant:"Uber"`, `category:"transport"`, `payerText:"me"`, `split:{method:"exact", participants:[{nameText:"Amit",allocation:"exact",valueText:"500"},{nameText:"Neha",allocation:"remainder",valueText:null}]}`.
The payer is not a participant, because "X owes N" means X's share.

Expected model output for *"I paid 1,200 rupees for dinner at Truffles, split equally between me, Rahul, and Priya"*:
`amountText:"1200"`, `currency:"INR"`, `currencyText:"rupees"`, `description:"dinner"`, `merchant:"Truffles"`, `category:"food"`, `payerText:"me"`, `split:{method:"equal", participants:[me, Rahul, Priya all "equal"]}`.

**Rules for the model** (enforced in the prompt and re-checked in code):

- "The rest", "remaining", "baaki" and "bacha hua" mean the remainder.
- "Split equally **with** X" includes the speaker; "**between** X and Y" includes only the people listed (this keeps the current behaviour).
- Any entry in `uncertain` forces a clarifying question instead of a clean preview.
- These stay `unsupported`: per-dish itemised splits by voice (itemized bills have their own review since 10 December 2026, see AGENTS.md), more than one payer, and currency conversion.

### 2c. Split calculator (new, deterministic)

- **Equal:** keep the current `splitEqual` exactly as it is, so existing saved expenses still check out to the paisa.
- **Exact:** fixed amounts in paise. Anyone marked "the rest" shares whatever is left of the total, equally.
- **Percent:** the percentages must add to 100%, or to less than 100% when someone takes the rest.
- **Shares:** weights, for example "Amit 2, Neha 1".
- **Rounding:** leftover paise go to the largest fractional remainders, with ties broken payer first, then in spoken order. The shares always add up exactly to the total.
- **Extras:**
  - "+10% tip" is added to the total.
  - "Including GST" is shown for information only.
  - For exact and percent splits, extras are spread in proportion to each person's share.
- **Always true for a saved expense:** shares add to the total, no share is negative, no participant appears twice, at most 20 participants, at most ₹1 crore.
- **How it's saved:**
  - Each non-equal expense gets a new `split: {method, input}` field. Equal expenses don't have it, so old data stays valid.
  - When the ledger loads, `validateState` recalculates shares from `input`. This keeps the repo's rule that saved shares must be reproducible.
  - The ledger moves to version 3 on the first non-equal save, the same way it moved to version 2 when members were added.

### 2d. Validation and fallback

| Check (in order) | If it fails |
|---|---|
| Output has the right shape | Use the rule parser; keep the words |
| Every name, merchant, description and value appears in the words ("500" counts as matching "five hundred" or "₹500/-") | Use the rule parser; keep the words |
| Every number in the sentence is used exactly once (total, a person's amount, an extra, or a date) | Ask: "Some amounts weren't assigned" |
| Names resolve: exact match → nickname or unique first name → **suggestion** → unknown | Show choices: *[Did you mean Neha Gupta?] [Add Neha to group] [Pick member]* |
| "I / me / maine" resolve to the person adding the expense | Existing "Who's adding this expense?" question |
| Split maths | One question with tap-to-fix options (below) |
| Currency is not INR | "Enter the amount in rupees" (no conversion) |
| Recognition confidence below 0.65 | Existing "check these words" step |

**When the amounts don't add up:**

- **Parts add up to less than the total, and the payer is listed:** ask "₹500 + ₹300 = ₹800 of ₹850. Who covers ₹50?" with options *[Split ₹50 equally] [Payer] [Edit]*.
- **Parts add up to less than the total, and the payer isn't listed:** the payer keeps the rest. The preview shows a badge: "Assumed: your share ₹350".
- **Parts add up to more than the total:** offer *[Use ₹900 as total] [Edit]*.
- **Percentages add up to 90%:** offer *[Give 10% to …] [Edit]*.
- **No total given, but every part is:** use the sum of the parts as the total, but only after the user taps to accept it.

**Matching names that sound alike:**

- Before comparing, names are simplified:
  - Hindi script is converted to Latin letters.
  - Doubled vowels are shortened: aa→a, ee→i, oo→u.
  - Look-alike letters are merged: w/v, ph/f, z/j.
  - Double consonants are collapsed and a trailing "h" is dropped.
- A name then counts as a likely match if it scores at least 0.88 on Jaro-Winkler similarity or sounds the same.
- A likely match appears as a pre-selected suggestion the user must tap. It is never applied silently (decision 1).

**Fallback order:** Groq, then the extended rule parser, then the manual form filled in with whatever was understood. The user's words are never lost; that guarantee already exists.

---

## 3. Data flow and UI/UX

**"Split 850 for Uber…", end to end:**

1. The user holds the button and sees their words appear live, then releases.
2. The rule parser picks out the total (850), "Uber", the payer ("I"), "Amit owes 500" and "Neha … the rest". The parse is complete, so no network call is made.
3. Name matching: "I" becomes the person adding the expense (the app asks once if nobody is selected); "Amit" and "Neha" match group members.
4. The calculator gives Amit ₹500, Neha ₹350 and the payer ₹0, which adds up to ₹850.
5. The draft becomes a preview: amount 85000 paise, payer, participants, `split:{method:'exact',input}` and the shares. A fresh confirmation token is issued.
6. Any edit cancels that token. The user taps "Update preview", then confirms again with "Good to go".
7. The expense is saved as version 3 data, the cloud backup syncs, and the status line reads "Saved · Amit owes you ₹500 · Neha owes you ₹350".

```
┌ Uber · Transport ─────────────────── ₹850 ┐
│ Paid by Priya (you)            Exact split │
│ Amit      ₹500    said “500”               │
│ Neha      ₹350    “the rest”               │
│ Priya     ₹0                               │
│ Split [850] for [Uber]—[I] paid, [Amit]…   │  ← words highlighted by role
│ [ Good to go ]              Edit details   │
└────────────────────────────────────────────┘
```

- **Highlighted words:** the same evidence check that ties each field to the spoken words can underline the amount, payer and people in the transcript. Judges see *how* it understood the sentence, at almost no extra cost.
- **Split editor:** used in "Edit details", the manual form and the multi-expense review. It has an Equal | Exact | % | Shares switch, one row per member (tick box plus value), a live footer ("₹50 left to assign" or "100% ✓") and a "Split the rest equally" button. It uses the same validation as voice entry.
- **Labels:** the expense list and detail dialog currently hard-code "Split equally"; they'll show the actual method.

### Files to create

| File | Purpose |
|---|---|
| `public/split-engine.js` | Pure split maths, rounding, extras, error codes |
| `public/name-match.js` | Name simplification, sound-alike keys, similarity, suggestions |
| `public/split-editor.js` | Split method editor shared by the preview, manual form and multi-expense review |
| `supabase/migrations/<ts>_ledger_schema_3.sql` | Allow version `'3'` in the cloud ledger |
| `test/split-engine.test.js` | Invariants, rounding, randomised totals |
| `test/name-match.test.js` | Indian name variants; confirms nothing is auto-resolved |
| `test/smart-split.test.js` | End-to-end runs of both target sentences in English and Hinglish |
| `docs/SMART_SPLIT.md` | Scope, schema and limits (matches the repo's docs convention) |

### Files to modify

| File | Change |
|---|---|
| [public/domain.js](../public/domain.js) | `validateDraft`, `commitDraft` and `validateState` use the calculator; data version 3 |
| [public/numbers.js](../public/numbers.js) | New `amountsIn()` that labels each amount's role; support "k", "bucks", "/-", "lac/cr", "twelve fifty" |
| [public/conversation.js](../public/conversation.js) | Grammar for owes / pays / each / rest / except / % / shares / tip; a new split question in `advance()` |
| [public/language.js](../public/language.js) | New prompts; preview text shows the method; name suggestions; words for "the rest" and exclusions in English, Hindi and Hinglish |
| [public/ai-fields.js](../public/ai-fields.js) | Schema v2; evidence checks for values; every-number-used check; narrower "unsupported" regex |
| [lib/groq.js](../lib/groq.js) | Prompt rules for amounts per person, "the rest" and extras |
| [lib/interpret-endpoint.js](../lib/interpret-endpoint.js) | Remove the extra login call; add stage timings to the response (no user content) |
| [public/workspace-voice.js](../public/workspace-voice.js), [public/ai-runner.js](../public/ai-runner.js) | Pass the split details through; try the rule parser first |
| [public/expense-batch.js](../public/expense-batch.js) | Accept non-equal methods; include `split` in the duplicate-save check |
| [public/speech.js](../public/speech.js) | Request 3 alternative transcriptions and pass them on |
| [public/app.js](../public/app.js), [public/index.html](../public/index.html), [public/styles.css](../public/styles.css) | Preview breakdown, badges, suggestion chips, highlighted words, split editor, labels |
| [AGENTS.md](../AGENTS.md), [BUILD_LOG.md](BUILD_LOG.md), [COMMANDS.md](COMMANDS.md), [README.md](../README.md) | Record the scope change and the new commands |
| 7 existing test files (`batch`, `complete-commands`, `groq`, `member-expense-boundary`, `natural-phrases`, `optional-attribution`, `voice`) | Change equal-only assertions to the new behaviour |

---

## 4. Hackathon readiness

### Latency

The target is under about 1 second from release to preview on the common path. The current path has not been measured yet; Milestone 5 adds stage timings so rehearsals give real numbers.

- **Rule parser first:** the scripted demo sentences resolve locally in milliseconds, with no network or quota use.
- **AI path:**
  - Remove the extra Supabase login call.
  - Wake the Vercel function when the button is pressed, so its cold start happens while the user is still speaking.
  - Keep the fixed part of the prompt first so Groq can reuse its cache.
  - Tighten the output token limit.
- **How fast it feels:** words appear while holding, a placeholder preview card shows on release, and "Good to go" is already focused.

### Demo-day checklist

- **Quota:** raise the AI limits for the event (decision 4), or rely on the rule parser for scripted sentences.
- **Demo group:** create it through "Create group" with distinct names that recognise well (Rahul, Priya, Amit, Neha). Don't edit the sample groups: `validateState` rejects any change to them.
- **Laptop setup:** grant microphone permission in Chrome beforehand. Chrome's speech recognition needs internet, so have a phone hotspot as backup and typing or Wispr Flow as plan C.
- **Data:** export the ledger as JSON before going on stage.
- **Audio:** use a mic close to the mouth. Hold-to-speak already ignores crowd noise before and after speaking.

### Indian English, currency phrasing and noise

| Spoken | Understood as |
|---|---|
| "1,200 rupees", "₹1200", "Rs 1200", "1200/-" | ₹1,200 |
| "1.2k", "two k", "2K bucks" | ₹1,200 / ₹2,000 (new) |
| "twelve hundred", "twelve fifty", "one fifty" | ₹1,200 / ₹1,250 / ₹150 (the last two only next to a currency or amount word; new) |
| "dedh sau", "dhai hazaar", "1 lac", "2 cr" | ₹150 / ₹2,500 / lakh / crore ("lac" and "cr" are new) |
| "$20", "20 dollars" | Asks for the amount in rupees |
| "the rest", "baaki", "bacha hua", "बाकी" | Remainder |
| "except / excluding / chhodkar Rahul" | Everyone except Rahul |
| "fifty-fifty", "half-half", "aadha aadha" | Equal split between two people |

- **Names:** the best-of-three pick plus sound-alike suggestions handle cases like "near" or "Nehaa" for Neha, "Pria" for Priya and "Rahool" for Rahul.
- **Noise:** the existing confidence check and "check these words" step stay in place, and words are shown live so the presenter can see what was heard.

### Edge-case tests to write

- Totals that don't divide evenly (₹100 three ways).
- "The rest" landing on ₹0.
- Parts that add to more than the total.
- Percentages adding to 99%.
- "I" when nobody is selected.
- Two members called Rahul.
- An unknown name.
- "Kal" (it can mean yesterday or tomorrow, so the app asks).
- Multiple payers (unsupported).
- Non-INR currency.
- Words cut off mid-sentence.
- The Hinglish forms of both target sentences.

---

## Milestones

Each one keeps `npm test` passing and lands as its own commit.

1. **M1:** split calculator, data version 3, `domain.js` changes, Supabase migration, tests. Nothing visible changes yet.
2. **M2:** rule parser for owes / rest / except / % / shares / tip, the currency word list, name suggestions.
3. **M3:** Groq schema v2, checks and prompt, with tests using fake model responses.
4. **M4:** UI: preview breakdown, split editor, highlighted words, suggestion chips.
5. **M5:** speed and demo hardening: remove the extra login call, warm-up, stage timings, quota, demo group, rehearsal script.
6. **Optional M6:** Whisper fallback, only if decision 2 is yes.

## Open decisions (recommendation first)

1. **Sound-alike names:** suggest and require a tap (recommended), or auto-accept a single strong match with a visible "≈" badge.
2. **Speech:** browser recognition plus best-of-three (recommended), or also add Groq Whisper.
3. **Order:** rule parser first when its result is complete (recommended: faster and saves quota), or always AI first as today.
4. **Demo quota:** raise the 100-calls-per-day overall limit for the event?
5. **Out of scope for this version:** per-dish splits (except the itemized bill review, approved 10 December 2026), multiple payers, currency conversion, recording repayments.
