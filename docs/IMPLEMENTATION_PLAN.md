# myFinGrid Voice Split — delivery plan

Current progress: Steps 1 and 2 completed; Step 3 local ledger implemented with verification recorded in BUILD_LOG.md; the owner subsequently requested a simpler myFinGrid-inspired glass interface and authorized public source publication. See BUILD_LOG.md for observed verification and publication status. The phases below remain the delivery baseline.

Original status: planning baseline, 27 November 2026. Implementation is paused while this plan is presented. A fresh local repository and partial, untested scaffolding already exist. No public GitHub repository, runnable release or deployment has been published. A private, unpublished Sites project has been reserved for preview hosting.

## Product and release boundary

Deliver an independent, MIT-licensed expense-splitting prototype that anyone can clone and start without accounts or secret keys. Its main task is completed by speaking: add an expense, clarify missing information, preview shares, explicitly confirm, ask for balances, and correct a selected expense. Provide a typed alternative at every step.

Contest v1 uses fictional sample groups, English-first recognition, INR and equal splits. Confirmed records persist on the current browser/device. This is a working local expense ledger, not a synchronised service for real group members. Personal and business sample groups remain separate. Recording a split does not move money.

The signed-in contest dashboard reviewed on 27 November requires public GitHub code, docker-compose.yml, startup without secret keys, approximately 300+ lines of original hackathon code, a YouTube demo of at most three minutes, and a text-readable PDF deck. The live link is optional. It lists 30 November at 11:59 pm as the deadline; verify the displayed cutoff/timezone again before the single final submission. The public landing page contains conflicting older details.

## Phase 1 — repository and publication boundary

- Work only in `/Users/priyanshtyagi/voice-split`, a separate Git repository, not a fork or subdirectory of the private app.
- Proposed public repository: `priyanshty19/myfingrid-voice-split`; confirm name availability before creation.
- Write an independent implementation. Do not copy private Git history, database schema, customer fixtures, credentials, app configuration, or internal documents into it.
- Add MIT LICENSE, README, CONTRIBUTING, SECURITY and ignore rules. Check provenance and licences for any future reused assets or code. The current standalone source is newly written rather than copied from myFinGrid's adapted settlement engine.
- Establish `main` as the release branch and use short feature branches with CI checks. Review the exact tracked-file list and scan for secrets before the first public push.
- Preserve a truthful original-code history and disclose any reused third-party code. Do not pad line counts to satisfy the contest requirement.

Exit: a clean, documented public repository containing only the standalone project, with no connection or remote pointing to the private myFinGrid repository.

## Phase 2 — runnable foundation

Use browser HTML/CSS/JavaScript modules and a small Node static server. No external runtime packages, database, authentication provider or paid AI API is needed. Use browser speech recognition/readback with feature detection and an editable transcript. Document that browser recognition may send audio to an external speech service and is not universally supported or reliably offline.

- `public/`: interface, commands, calculations, speech and local persistence.
- `test/`: independent examples and failure-path tests.
- `server.mjs`: local/Docker static server and health endpoint; no customer API.
- `scripts/`: syntax checks and static build.
- `docs/`: implementation plan, supported commands, privacy, testing and release evidence.
- `Dockerfile` and `docker-compose.yml`: one-command startup without credentials.
- `.github/workflows/`: checks and container startup verification on clean runners.

Commands: `npm start`, `npm test`, `npm run check`, `npm run build`, and `docker compose up --build`. Docker runs without host secrets, database volumes or private-app mounts. Start the main screen even when speech recognition is unavailable.

Exit: a fresh clone starts and displays the sample app with no environment file, dependency on myFinGrid or external API key.

## Phase 3 — reliable split ledger

Create three fixed sample groups: Flatmates, Goa weekend and Studio partners. Include two people named Rahul in Flatmates to exercise ambiguity. Treat “I” and “me” as the current fictional sample member, not an authenticated identity.

- Store currency as safe integer paise, with explicit input bounds and no silent fractional rounding.
- Compute deterministic equal shares that total the expense exactly, including remainder paise. Display the remainder rule.
- Validate group, payer, unique participants, amount, description and calendar date before confirmation.
- Use IST calendar dates for default expense dates.
- Compute net balances independently for each group; do not combine business and personal ledgers.
- Persist only on explicit confirmation; cancellation leaves the saved ledger unchanged.
- Keep stable request identifiers so repeated confirmation cannot add the same entry twice.
- Save corrections by replacing the selected expense once, not by adding another expense. Detect stale edits.
- On full, denied or corrupt storage, retain the draft and report failure without claiming success. Preserve unreadable saved data for export/recovery.
- Detect another tab's changes before saving. Document local storage's limits; it is not a transaction-capable multi-user database.
- Support local JSON export and explicitly confirmed reset of this app's data only.

Exit: calculation and persistence tests prove totals, group separation, duplicate prevention, rollback-on-failure behavior and correction integrity.

### Owner-requested addition after Step 3

Provide an optional Simplify balances view within each group. Suggested payments must preserve each member’s exact net balance in integer paise, must not mix groups or modify expenses, and must not imply that money was transferred. Verify conservation, zero final balances, deterministic output, tiny amounts and corrections.

## Phase 4 — complete voice interaction

Owner-approved Phase 4 scope supersedes the original English-only parser: implement bounded English, Hindi and Hinglish transcripts in every mode. Keep English controls and localized clarification/readback. Use browser recognition (`en-IN`, `hi-IN`), optional external Wispr dictation into the editable transcript, no embedded API/model/keys/backend. Publish supported examples and limits in `docs/COMMANDS.md`.

Identify speaker → hear expense → clarify → preview identities and shares → explicitly confirm → save. Ask “Who’s adding this expense?” on first group entry, accept a spoken name/selection, and remember the fictional member per group for this page session. Show Adding as / Switch; freeze identity during a draft. Pronouns resolve to speaker, independently of payer. Display historical `you` as Guest member without changing its stored identifier. Balances stay neutral until selection. This supplies context and attribution, not authentication or privacy enforcement.

New expenses record optional membership-validated `createdById`; corrections retain the original creator and record `updatedById`. Historical missing attribution remains unrecorded. Preserve request IDs, versions, snapshot checks and failed-write previews. Every save uses the shared manual/voice validation, preview and persistence path.

Low/unknown confidence needs explicit transcript acceptance. Only a complete preview plus the confirmation button or a fresh listening turn with exact `confirm expense`, `खर्च सेव करो`, or `kharcha save karo` saves. Generic yes/haan never saves. Every listening turn starts at the microphone button, times out after 30 seconds and is invalidated on close/cancel/language changes; stop before readback. Document actual Chrome/Android microphone checks separately from controlled substitutes.

The interaction states are idle, listening, transcript review, clarification, share preview, saving, saved/cancelled, and recoverable error.

1. Select or name a sample group; make the active group visible.
2. Start listening after a clear microphone/privacy explanation. Provide stop and cancel controls.
3. Show editable recognised text. Low-confidence speech requires transcript review before processing.
4. Extract amount, description, payer, participant names and equal-split intent. Handle digits, English/Hindi number words, Devanagari digits, Indian units and everyday expressions such as dedh sau/dhai hazaar/saadhe teen sau. Reject ambiguity and excess precision. Today defaults to IST; other dates require explicit clarification or a date field.
5. Resolve names only within the chosen group. “Rahul” must ask which Rahul; an unknown person must never silently become someone else.
6. Ask one focused question at a time for missing details. Accept spoken answers, choice buttons or typing. Do not assume everyone participates or silently change an unsupported split method to equal.
7. Display and optionally read the group, payer, total, participants, individual shares and rounding rule.
8. Accept explicit spoken/button confirmation or cancellation. Recognition alone must never write an expense.
9. Answer balance questions from the saved ledger, with optional readback.
10. Allow selection of an existing expense, a spoken correction, a new preview, and explicit confirmation before replacement.

Handle denied microphone permission, no speech, unsupported browsers, network errors, stopped sessions and late speech callbacks. Stop listening before readback to prevent the app hearing its own answer. Audio recordings are never saved by the app. Keep new commands distinguishable from clarification answers and avoid silently discarding an active draft.

Exit: a user can complete the core flow by voice, including ambiguity and confirmation, while typing offers the same behavior when speech fails.

## Phase 5 — usable interface

Build a responsive single workspace: sample groups, saved expenses and net balances alongside the voice composer, clarification choices and editable preview. Make the current group and fictional/local-only nature clear throughout.

Include keyboard operation, labelled controls, visible focus, readable type, screen-reader announcements and reduced-motion support. Never claim successful saving before persistence succeeds. Keep confirmations close to the amount and shares. Show microphone, listening, processing and error states distinctly. Avoid rendering transcripts or names as HTML.

Exit: the full flow works at desktop and narrow mobile widths, with no hidden action required to complete or recover from it.

## Phase 6 — verification and staging

Automated checks:

- Money: decimal and Indian-formatted amounts, spoken numbers, invalid/negative/oversized amounts, tiny totals and non-divisible shares.
- Commands: ambiguous and unknown names, missing details, duplicate participants, explicit payer exclusions, unsupported split types and multiple amounts.
- State: early confirmation, cancellation, duplicate confirmation, corrections, stale edits and cross-group identifiers.
- Storage: reload, schema validation, corruption, unavailable storage, write failure and changed data in another tab.
- Speech adapter: supported/unsupported browser, low confidence, errors, stop/abort, late events and readback/listening cleanup.
- Server/container: health endpoint, correct content types, private-file/path exclusion and startup without environment keys.

Run browser checks for typed end-to-end entry, ambiguity resolution, balance queries, correction, cancellation, reload persistence and responsive layout. Test actual microphone recognition/readback on supported desktop and mobile browsers separately; mocked recognition is not evidence of real accent or microphone performance.

Publish a staging build from a known commit after local checks. Verify the staged main flow and capture evidence before production promotion. Docker is not currently installed on the development machine; run actual container verification in CI or another Docker-capable environment before claiming Docker support is verified.

Exit: required checks pass, browser/device limits are recorded, and a reviewer can reproduce startup from a clean clone. An unrun check is reported as unrun.

## Phase 7 — release and contest package

- Promote the verified staging commit to the final live demo; preserve owner-private hosting until public demo access is explicitly selected.
- Confirm public source access, repository licence, one-command startup and all README commands.
- Record a demo of at most three minutes showing a successful entry, a Rahul clarification, confirmation, balances and a correction. Use fictional data only.
- Produce a text-readable PDF deck covering problem, primary users, solution, dependencies/fallbacks and first-user launch plan. Keep existing impact targets labelled as targets.
- Tag the tested release, add a changelog and record source commit, checks actually run, staging/production status and known limits.
- Prepare final repository/video/deck/demo URLs. The user performs or explicitly authorizes the single contest submission; building the app does not submit it.

Exit: a reproducible, honestly documented open-source contest release, plus a complete submission package.

## Suggested schedule

| Date | Milestone |
| --- | --- |
| 27 November | Scope and repository boundary; runnable foundation. |
| 28 November | Ledger plus complete voice/clarification/confirmation flow. |
| 29 November | Failure-path tests, clean-clone/container verification and staging. |
| 30 November | Final fixes, tested release, demo/deck and submission before the verified cutoff. |

This is a target schedule, not a promise to skip verification if work slips. Prioritise the complete equal-split flow over adding more split methods or languages.

## After the contest: a collaborative product

V1 is a local prototype. A subsequent release can add real group creation/invites, identity, a separate database, server-side membership checks, transactional idempotency, multi-device synchronisation, export/erasure and conflict handling. These require their own security and persistence design and still must not connect to myFinGrid's private customer database. Validate demand with the proposed 20-group pilot before expanding languages, split methods or integrations. Measure completion without help, entry time versus typing, corrections, abandonment and two-week usage; do not report targets as observed outcomes.

## Current implementation status

- Phases 1–4: public independent repository, branded interface, reliable exact local ledger, balance simplification and multilingual voice/identity flow implemented. Verification details and device limits are recorded in the build log.
- Phase 5: responsive navigation/composer refinement and Vercel deployment configuration implemented. Its prepare-only boundary was explicitly superseded by the Phase 6 hosting request. Docker Compose remains the judges’ one-command startup path.
- Phase 6: verify and publish GitHub-connected Vercel builds, Mumbai regional configuration and private anonymous-guest Supabase backup. Real shared groups/sign-in remain outside scope. Hinglish display uses Latin letters and numeric amounts.
- Remaining: real Chrome/Android speech checks, live staging/release, final demo/deck and contest package. No deployment or submission is implied by preparing configuration.

## Latest owner amendments

Read-aloud is completely disabled, superseding all earlier readback requirements. Simple private group creation is now included: group name and member names, no invitations or shared accounts. Phase 6 core is publicly deployed with GitHub sync and a Mumbai private guest backup; physical iPhone Safari/Android microphone accuracy remains unverified. Next is Phase 7: demo video, short deck, reproducible release and contest package. Contest submission is a separate action.
