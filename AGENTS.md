# Repository working agreement

## Scope and source of truth
- Work only in `/Users/priyanshtyagi/voice-split`, an independent repository. Do not move implementation into the empty `myFinGrid-VoiceSplit` workspace without an explicit change of scope.
- Follow `docs/IMPLEMENTATION_PLAN.md`; record each completed step, changes, checks actually run and remaining limits in `docs/BUILD_LOG.md`.
- Current scope: Phase 6 verification and live GitHub-connected Vercel deployment, plus the owner-requested private guest Supabase backup in Mumbai (no login screen). Retain the responsive branded UI and multilingual speaker identity. Preserve exact shares, attribution, explicit preview confirmation, request/version/snapshot safeguards, failed-write recovery and balance simplification. See docs/COMMANDS.md and docs/PHASE_4_VERIFICATION.md. No microphone result alone may persist an expense.
- Do not copy private myFinGrid source, history, schema, customer data, credentials, configuration or internal documents. Use fictional fixtures only. Exception: the owner explicitly requested reuse of the logo and favicon; keep these in `public/assets/brand/` with provenance.

## Ponytail (full)
- Read the affected code and all callers before changing it. Identify affected tests, fixtures, configuration and exports.
- Make the smallest complete change. Reuse existing code, platform features and installed dependencies before adding anything new.
- Avoid speculative abstractions, options and dependencies. Preserve validation, error handling, security and accessibility.
- Add a focused test or self-check for non-trivial new logic. Trivial documentation changes need no new tests.
- Mark known implementation shortcuts with `shortcut: <limit>, <when to upgrade>`.
- Report what changed, checks actually run, skipped checks and material risks. Never present scaffolding or an unrun check as verified behavior.

## Product boundaries
- V1: English/Hindi/Hinglish bounded commands, English UI controls, INR, equal splits, fictional sample groups and device-local storage. No visible login, shared group access, money transfer or connection to private myFinGrid systems. Optional anonymous-guest backup is permitted in the dedicated Mumbai project.
- Always provide typing as an alternative to speech. Explain that browser speech services may send audio externally.
- Persist only after explicit confirmation. Preserve drafts on failed saves; never claim success before persistence succeeds.
- Use safe integer paise, deterministic exact-total shares, group isolation and IST calendar dates.

## Repository and verification
- Keep `main` as the release branch; use short feature branches for implementation. Review changes and run relevant checks before merging.
- Intended commands: `npm start`, `npm test`, `npm run check`, `npm run build`, `docker compose up --build` (Node.js 22+). Node checks/build and Docker startup run in GitHub CI; document actual device speech checks separately.
- Review the exact publication file list, secrets and third-party provenance before any public push. Exclude local hosting metadata and credentials.
- The owner authorized creation and publication of `priyanshty19/myfingrid-voice-split` on 27 November 2026. Keep private app source/history, local metadata and secrets excluded. Deployment and contest submission remain separate actions.
- Actual microphone, browser and Docker checks must be reported separately from mocks, syntax checks and static builds.

## Voice and identity guardrails
- Keep speaker separate from payer; pronouns resolve to the selected group member. Freeze the speaker for a draft and retain the canonical stored member identifier `you`, displayed as Guest member.
- Use explicit aliases and focused clarification; never fuzzy-match unknown people or default missing participants to everyone.
- Only a complete preview and a confirmation button/fresh exact confirmation phrase may save. Unknown/low speech confidence requires explicit transcript acceptance. Invalidate listening tickets on cancellation, close, language changes and manual edits.
- Preserve original creator on corrections; legacy attribution stays absent. Save only validated group-member attribution. These demo personas do not provide authentication or private access.
- Browser recognition is best effort; do not claim real language accuracy from controlled speech substitutes. No embedded Wispr API or new speech model. Cloud uses only a public Supabase URL/publishable key in the client and authenticated anonymous sessions with owner RLS; never expose service-role/secret keys.

## Phase 5 hosting boundary
- Historical Phase 5 boundary: the owner selected Prepare deployment only. This is superseded by the explicit Phase 6 request to deploy with GitHub sync, select India regions and connect a private guest Supabase ledger.
- Keep docker-compose.yml and Dockerfile as the judges’ reproducible, credential-free startup path. Vercel serves the static dist build of the same public assets; it does not use this Compose stack.
- Keep one Add expense entry action, Groups/Activity/About reachable on both layouts, exact shares and explicit confirmation adjacent in the preview. Extra dictation details may be disclosed on demand; uncertain transcripts must open for review.

## Phase 6 cloud and verification
- Vercel project myfingrid-voice-split is linked to priyanshty19/myfingrid-voice-split: main is production; branch pushes get previews. Run checks before publishing and verify the deployed SHA. Tests run in Vercel build as well as GitHub CI; Docker startup is checked by GitHub CI.
- Supabase project jedpanaruusromvzvuzv is dedicated to this prototype in ap-south-1 (Mumbai). Never use the separate private fingrid project. Vercel function region is bom1; CDN delivery and external browser speech are not guaranteed India-only.
- The owner chose Private guest ledger, no login screen, in organization priyanshty. Anonymous Auth sessions own their snapshots through auth.uid() RLS. Demo member names remain attribution, not cloud authorization.
- Local confirmation/save stays authoritative. Cloud backup runs only on confirmed saved snapshots; report backup failures separately. Use compare-and-swap versions, preserve both sides on conflict and require explicit review before replacing a local copy. Never auto-merge divergent ledgers.
- Hindi is written in Devanagari wherever it is written or spoken (owner request, 9 December 2026): Hindi and Hinglish sessions use the Devanagari wording, and heard or typed Hindi words are shown in Devanagari with numeric amounts. The parser still reads the romanized Latin words; edited Devanagari words map back to the Latin words they were shown for. Conversion both ways is deterministic and editable, not a translation model; unresolved names still require clarification. Saved group names, member names and descriptions keep the spelling they were saved in.
- Preserve licenses for the pinned Supabase SDK and bundled dependencies. Use npm ci before checks/build; no Supabase settings or secret keys are required for the Docker/local main screen.

- Latest owner instruction: disable all read-aloud output. Never invoke SpeechSynthesis or add an automatic spoken response/readback control. Microphone recognition remains available.

- Owner-authorized private group creation: name and 2–20 member names only; preserve sample fixtures, stable IDs, explicit persona selection and guest-ledger isolation. This does not grant shared access or invite members.

- Latest composer request: no language selector or Dictation Help disclosure. The rounded Add expense microphone button replaces Start microphone. Infer transcript language conservatively, preserve neutral-answer language and confidence/confirmation tickets, and show spoken Hindi/Hinglish in Devanagari with numeric amounts (superseded 9 December 2026; it was Latin letters). Browser ASR follows session transcript language (initial en-IN; Hindi/Hinglish hi-IN), not guaranteed automatic audio language detection.

- Speaker picker uses a native dropdown labelled Who’s adding this expense?, without authentication warnings or identity button lists in the composer. Keep per-group memory, explicit selection and draft freezing. The owner resumed and authorized optional Groq interpretation on 29 November 2026; see docs/GROQ_SETUP.md.

- Natural phrase support retains rule-based fallback and now optionally uses Groq through the server-only endpoint. Preserve focused name/amount/date clarifications and exact paise. Preview edits use the shared manual validation path, invalidate old confirmation tickets and require Update preview before a fresh confirmation. Explicit split equally with includes the selected speaker, while between/among uses only the named list.

- Group creation uses removable member chips. Accept comma-separated names, pasted new lines and Enter/Add; include any pending input on Create group. Keep 2–20 distinct full names, preserve input on validation/save errors and reuse canonical group persistence.

- Latest owner scope: one primary Voice button routes group creation, member additions, navigation, balances/simplification and expense entry/correction through WorkspaceFlow. Keep press-to-speak/release-to-stop for fresh turns, manual alternatives and disabled read-aloud. New group/member changes need their own editable preview and exact confirmation; low confidence stays gated.
- Membership confirmation upgrades a ledger to schema 2 with group versions and append-only stable member IDs; legacy schema 1 remains readable. Never modify historical expense IDs/shares or regenerate existing members. The dedicated Mumbai guest-ledger constraint accepts schema 1/2, with owner RLS/CAS unchanged. Rollback must retain a schema-2 reader. No automatic recording or new STT provider is enabled. Optional Groq interpretation is separately authorized below.

- Latest microphone request: hold to speak, release to stop, with a persistent lower-right phone footer. Keep the same button mounted through capture. Pointer cancel/lost capture, blur, hiding and closure abort; Space/Enter support hold/release and screen-reader activation may toggle. Never interpret interim words while held. Use cumulative segments, bounded finalization and mandatory review for uncertain/interrupted words; do not claim real Safari accuracy from controlled substitutes.

- Latest owner request: avoid repetitive questions. Complete uncertain commands may be interpreted into an unsaved tentative preview; one explicit “Words are correct · Save” button accepts that unchanged transcript and confirms the displayed result. Incomplete uncertain commands retain the acceptance gate. Edited words invalidate confirmation until reinterpreted; spoken confirmation remains a fresh exact turn. A create-group plus first-expense command stages both changes and persists one snapshot after one combined preview. Unqualified equal splitting in that compound command targets its explicit new member list; ordinary expenses still require participants. Never infer speaker from payer.

- Latest owner correction: a complete named-payer command must not be blocked by speaker selection. Entry attribution is optional for fully named expenses; leave actorId/createdById/updatedById absent rather than inferring the speaker from payer. Ask identity only for personal pronouns, implied speaker shares or personal balances, retaining draft fields on clarification. Hide an unneeded empty composer identity picker. Manual entries and preview edits allow absent attribution. For a new group’s first transaction, an omitted method defaults visibly to equal splitting across its explicit new member list; explicit subsets and unsupported/ambiguous intent must not be overwritten. Ordinary expense participants/method requirements remain.

- Latest owner interaction: the main page Hold to speak must capture in place first; open the transcript/review popup only after release and recognition completion. Do not transfer the main pointer capture into a popup. Show starting/listening/processing on the original button/page. A visible page notice explains external speech processing before requesting browser permission; native first-use permission may require holding again. Popup microphone turns remain hold/release. Buffer early service completion/errors until release; cancel Escape/blur/hiding/lost gestures, ignore late callbacks, and retain explicit word/preview confirmation.
- Latest owner request (9 December 2026), superseding the hold/release lines above: tap to start recording, tap again to stop, on the page, popup and Business buttons. The toggle reads the recognizer's real state, so a recording that ends by itself needs no extra tap and opens review at once; a second tap within 400 ms is ignored. Escape and hiding the page cancel a page capture; window blur no longer does. The 90-second limit, five resumptions, bounded finalization and explicit word/preview confirmation are unchanged.
- Owner report (9 December 2026): a trip told as a story (“main … trip per ja raha hun Guwahati Tyagi ke sath … naya group banega … 3000 ka kharcha … jo ki main yani ki Sahu ne kiya”) creates the group from spoken words only: the place plus the spoken trip word as the name, “ke sath/with” people and a self-named speaker (“main yani ki X”, “I, X”, “mera naam X”) as members, that speaker as Adding as. Names said outright stay as said. The editable combined review and Good to go are unchanged. While recording, the button is red (**Listening… (tap to stop)**), live words show without being read, and a pause resumes listening (at most 10 resumptions inside the 90-second limit). A हिंदी line shows English words in Devanagari for reading only; Hindi words are already shown in Devanagari.
- Balances read from the current person (owner request, 10 December 2026): owed to you is “You receive +₹X” in green, you owe is “You owe −₹X” in red, zero is “Settled” in a neutral style; other people keep a sign in a neutral tone. Labels and signs carry the meaning, colour repeats it. Completed Business payments read Received or Paid. Display only: the balance and simplification maths are unchanged.
- Personal change history (owner request, 9 December 2026): every confirmed change appends a hash-linked block (SHA-256 over canonical JSON) signed with a non-extractable ECDSA P-256 key kept in this browser. Tamper-evident, not a cryptocurrency or public chain, no login; sealing never blocks a save; reset keeps the history; checks report codes only, never names or amounts. The cloud backup keeps history append-only (guest_ledger_history migration, SQLSTATE VSH01 → review conflict, never an overwrite).
- Recurring expenses (owner request, 9 December 2026): a group keeps templates (name, weekly or monthly, start date, people, equal or a saved percentage/share rule; never an amount or payer). Each due date shows exactly one draft “Awaiting payment details”, worked out from the template and never stored, so it can't touch balances or sync. Words naming it (“Shivam paid ₹1,200 for Wi-Fi”) fill payer and total; the usual preview and confirmation save an ordinary expense with id `<template id>-<due date>`. Two waiting dates ask which; added members flag the split for review. Members can edit (from today on), skip one date, pause and resume; only someone in the group (Adding as) may change templates until sign-in lands.
- First-visit coach marks (owner request, 9 December 2026): a modal tour of at most five steps, shown once per browser (`myfingrid-voice-split:coach`), skipping controls that are not on screen; Skip/Escape end it; About & privacy replays it. It never starts recording or saves anything.

- Owner authorized Groq Free-tier integration for English/Hindi/Hinglish, with editable preview and explicit confirmation. Use server-only GROQ_API_KEY, fixed schema/model and source-evidence validation; no provider credential in browser/build output. No key is required for the main screen or Compose startup. A model result may propose fields, never confirmation, save instructions, attribution inferred from payer, invented names or money. New group plus first expense shares one snapshot/confirmation; original maths/version/request/storage protections remain.
- Production /api/interpret authenticates the existing guest token through the dedicated Supabase project and reserves durable private usage counters before Groq. Do not bypass missing auth/quota settings. Limits are 6/user/minute, 30/user/UTC day, 20/global/minute and 100/global/UTC day; counters only, no transcript storage. Local loopback counters are process-local only. Never claim this forces a paid provider account to be free. Groq's regional/data handling remains separate from Mumbai hosting.
- No real Groq call/model-language accuracy can be claimed until a key is configured and actual examples succeed. Controlled substitutes must be labelled. Preserve all original recognized/edited words through failure, cancel/ignore stale async results and avoid duplicate model calls. Existing corrections/navigation/balances/confirmations remain deterministic. Keep Type instead and manual editing accessible.

- Latest owner presentation: completed previews show Review and Good to go, without the transcript or speech/AI instructions. Retain underlying words, uncertain-result acceptance via the explicit review button, editable details, stale guards and manual/typing alternatives for incomplete commands.

- Owner authorized 2–5 expenses in one voice command for one new/existing group. Groq must return separate verbatim non-overlapping source clauses; validate each total/role/subset against its own clause. Never merge amounts, drop a declared item or reuse another item's participants. Show one editable review with per-item fields, refreshed exact shares and Good to go. Stage the new group and all entries in memory; persist once using stable per-item IDs, a batch marker, group snapshot and existing storage CAS. Invalid/missing fields, dirty edits, stale group snapshots, cancellation and failed writes save no partial batch. Single-expense corrections remain unchanged. No-key/failed AI multi-expense fallback must not quietly save a single transaction.

- Owner reported microphone cutoff during a second transaction: held capture now permits 90 seconds (legacy non-held turns retain 30), with at most five browser-session resumptions only while the same gesture is held. Preserve cumulative/interim segments and ignore callbacks from replaced engines; never reset the turn deadline or retry permission/network errors automatically. Release/cancel/blur/hiding stop queued restarts. Keep the 800-character boundary, bounded startup/finalization and a visible capture warning when text may be incomplete. Incomplete batch rows retain known names/payers even before the total is present; do not invent their amount, method or participants, and block the whole save until repaired.

- AI request diagnostics may log only a generated request UUID, status, safe stage/category and elapsed time. Never log transcript/model data, names, monetary values, guest IDs, bearer tokens or keys. Preserve field-level safe validation categories in errors without displaying raw provider text. A successful repeated API test is not proof that an actual browser retry succeeded; keep unconfirmed causes explicit.

- Groq provider output has ONE expenses array (0–5 items), never competing single expense and list fields. Normalize one item to the existing single-expense controller and 2–5 to batch review. Legacy identical redundant fields may normalize; conflicting entries must reject rather than silently drop a transaction. Preserve source/name/amount/date checks, explicit confirmation and stable request IDs.

- Participant prefill must retain exact spoken subsets. When raw rule tokens are unresolved, recover only exact group-name/alias coverage plus explicit connectors (including only/hi), preserving spoken order. Never discard an unexplained person, add an unspoken member, guess between duplicate first names, deduplicate a repeated participant or force an existing full name into two people. Validated AI participant names must not be overwritten by malformed rule tokens; duplicate-source safeguards remain authoritative.

## Scaler Whispr expansion (proposed in the Phase 0 pull request; takes effect when the owner merges it)
- Source of truth: docs/ENGINEERING_PLAN.md (both pillars, phases 0–11) and docs/SMART_SPLIT_PLAN.md (Personal Split detail). Work one phase at a time; each phase is one pull request from a feature branch into main. Never push directly to main.
- Approved defaults (plan section 14, 9 December 2026):
  - Sound-alike names are suggestions that need a tap, never silent matches.
  - Browser speech plus best-of-3 transcriptions; no new speech-to-text provider.
  - The rule parser runs first when its result is complete; AI is used otherwise.
  - The demo-day AI quota may be raised only through a separate, reviewed migration.
  - Business data starts in a browser store, then moves to a server-backed store.
  - Payout approval uses an app PIN for the demo.
  - Real-merchant login is post-hackathon.
  - GST uses the current GST 2.0 slabs (0/5/18/40); 12% is accepted only for entries dated before 22 September 2025.
  - The second mode is labelled Business.
- Personal Split: in addition to equal splits, support exact amounts, percentages, shares, "the rest", exclusions and tip/tax through a deterministic paise split engine.
  - The model extracts literal values and never computes shares.
  - Saved data upgrades to schema 3 only on the first non-equal save. Schema 1 and 2 stay readable, and existing equal shares must re-validate unchanged.
  - Out of scope: per-dish splits, multiple payers, currency conversion, repayment records.
- Business Khata:
  - Fictional demo merchant and parties only.
  - Voice may record entries and queue payouts, but never approve or send money. Approval is a separate screen with re-authentication, and bank/UPI details come only from saved records.
  - Only the mock payment rail runs; real rail adapters stay disabled stubs. The app never holds or routes funds.
  - Webhooks settle automatically only on an exact payment reference; weaker matches are suggestions.
  - Reminders are WhatsApp/SMS links the merchant sends; no automatic messaging.
- Read-aloud stays disabled everywhere except an opt-in "Speak summary" button for Aaj Ka Hisaab, off by default. Never speak automatically.
- A Supabase service-role key may be used only in server-side webhook and scheduled-job handlers (from Phase 9), never in public assets, the build output or logs. Applying migrations to the live Supabase project, changing quotas, or deploying requires the owner's explicit go-ahead at that phase.
- Never log amounts, names, VPAs, UTRs, phone numbers or GSTINs.
