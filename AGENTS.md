# Repository working agreement

## Scope and source of truth
- Work only in `/Users/priyanshtyagi/voice-split`, an independent repository. Do not move implementation into the empty `myFinGrid-VoiceSplit` workspace without an explicit change of scope.
- Follow `docs/IMPLEMENTATION_PLAN.md`; record each completed step, changes, checks actually run and remaining limits in `docs/BUILD_LOG.md`.
- Current scope: Phase 5 simple responsive UI, myFinGrid branding/glass surfaces and deployment preparation, retaining Phase 4 multilingual voice entry with group-scoped session speaker identity. Preserve exact shares, attribution, explicit preview confirmation, request/version/snapshot safeguards, failed-write recovery and balance simplification. See docs/COMMANDS.md and docs/PHASE_4_VERIFICATION.md. No microphone result alone may persist an expense.
- Do not copy private myFinGrid source, history, schema, customer data, credentials, configuration or internal documents. Use fictional fixtures only. Exception: the owner explicitly requested reuse of the logo and favicon; keep these in `public/assets/brand/` with provenance.

## Ponytail (full)
- Read the affected code and all callers before changing it. Identify affected tests, fixtures, configuration and exports.
- Make the smallest complete change. Reuse existing code, platform features and installed dependencies before adding anything new.
- Avoid speculative abstractions, options and dependencies. Preserve validation, error handling, security and accessibility.
- Add a focused test or self-check for non-trivial new logic. Trivial documentation changes need no new tests.
- Mark known implementation shortcuts with `shortcut: <limit>, <when to upgrade>`.
- Report what changed, checks actually run, skipped checks and material risks. Never present scaffolding or an unrun check as verified behavior.

## Product boundaries
- V1: English/Hindi/Hinglish bounded commands, English UI controls, INR, equal splits, fictional sample groups and device-local storage. No accounts, shared database, money transfer or connection to private myFinGrid systems.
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
- Browser recognition is best effort; do not claim real language accuracy from controlled speech substitutes. No embedded Wispr API, credentials, new model or shared backend in this phase.

## Phase 5 hosting boundary
- The owner selected **Prepare deployment only** on 27 November 2026. Keep Vercel settings/docs ready; do not create a hosted project, deploy, promote or change access as part of this phase.
- Keep docker-compose.yml and Dockerfile as the judges’ reproducible, credential-free startup path. Vercel serves the static dist build of the same public assets; it does not use this Compose stack.
- Keep one Add expense entry action, Groups/Activity/About reachable on both layouts, exact shares and explicit confirmation adjacent in the preview. Extra dictation/readback details may be disclosed on demand; uncertain transcripts must open for review.
