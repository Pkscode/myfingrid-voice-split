# Repository working agreement

## Scope and source of truth
- Work only in `/Users/priyanshtyagi/voice-split`, an independent repository. Do not move implementation into the empty `myFinGrid-VoiceSplit` workspace without an explicit change of scope.
- Follow `docs/IMPLEMENTATION_PLAN.md`; record each completed step, changes, checks actually run and remaining limits in `docs/BUILD_LOG.md`.
- Current scope: Step 3 reliable local ledger, with typed entry, explicit confirmation, corrections, storage recovery and tests. The owner additionally requested group-scoped balance simplification. Suggestions must preserve every member’s exact net balance and must not record payments or change expenses. Full voice interaction is Step 4.
- Do not copy private myFinGrid source, history, schema, customer data, credentials, configuration or internal documents. Use fictional fixtures only. Exception: the owner explicitly requested reuse of the logo and favicon; keep these in `public/assets/brand/` with provenance.

## Ponytail (full)
- Read the affected code and all callers before changing it. Identify affected tests, fixtures, configuration and exports.
- Make the smallest complete change. Reuse existing code, platform features and installed dependencies before adding anything new.
- Avoid speculative abstractions, options and dependencies. Preserve validation, error handling, security and accessibility.
- Add a focused test or self-check for non-trivial new logic. Trivial documentation changes need no new tests.
- Mark known implementation shortcuts with `shortcut: <limit>, <when to upgrade>`.
- Report what changed, checks actually run, skipped checks and material risks. Never present scaffolding or an unrun check as verified behavior.

## Product boundaries
- V1: English-first, INR, equal splits, fictional sample groups and device-local storage. No accounts, shared database, money transfer or connection to private myFinGrid systems.
- Always provide typing as an alternative to speech. Explain that browser speech services may send audio externally.
- Persist only after explicit confirmation. Preserve drafts on failed saves; never claim success before persistence succeeds.
- Use safe integer paise, deterministic exact-total shares, group isolation and IST calendar dates.

## Repository and verification
- Keep `main` as the release branch; use short feature branches for implementation. Review changes and run relevant checks before merging.
- Intended commands: `npm start`, `npm test`, `npm run check`, `npm run build`, `docker compose up --build` (Node.js 22+). They are not yet release-verified.
- Review the exact publication file list, secrets and third-party provenance before any public push. Exclude local hosting metadata and credentials.
- The owner authorized creation and publication of `priyanshty19/myfingrid-voice-split` on 27 November 2026. Keep private app source/history, local metadata and secrets excluded. Deployment and contest submission remain separate actions.
- Actual microphone, browser and Docker checks must be reported separately from mocks, syntax checks and static builds.
