# Phase 6 verification — 27 November 2026 (IST)

## Scope and story

A visitor chooses a fictional speaker, speaks/types an expense in English, Hindi or Hinglish, resolves ambiguity, reviews exact shares and explicitly confirms. The validated ledger saves locally first; an optional authenticated guest session backs up that confirmed snapshot to its private Mumbai Supabase row. Reload validates saved data before rendering balances. No application expense API or privileged database key is exposed through Vercel.

The owner additionally authorized public Vercel deployment with GitHub sync, selected Indian regions, chose a private guest ledger/no login screen and approved the dedicated project in organization priyanshty. This supersedes Phase 5’s prepare-only boundary. Real shared groups/accounts/invites and contest submission remain separate work.

## Automated and service checks

| Boundary | Result and evidence |
| --- | --- |
| Domain/storage/parser/speech | 58 Node tests pass, including 2,000 generated exact-paise ledger/settlement cases. |
| Cloud state machine | Confirmed-only backup, restoration, retry, no divergent overwrite, reviewed-snapshot restore, wrong guest metadata, invalid remote ledger, JSONB key order and save-during-connect race covered. |
| Hinglish output | Devanagari → editable Latin letters, numeric rupee amounts, mixed script, confirmation phrases and parser round-trip pass. |
| Build | Syntax and static builds pass both with no cloud settings and with the Mumbai public URL/publishable key. Service/secret-key values are rejected. |
| Dependencies | Exact versions/lockfile committed; npm audit reports no vulnerabilities. Bundled dependency licenses retained. |
| Real Auth/Data API | Anonymous sign-in, own ledger read/write, two-guest isolation, public-read denial, owner-change denial, stale CAS and malformed payload checks pass against the actual project. Optional reproducible command: npm run test:cloud with public settings. |
| Database privileges | RLS enabled; owner predicate on SELECT/INSERT/UPDATE. No anon table grant, no authenticated DELETE/TRUNCATE/TRIGGER privilege. Save function is invoker-only with empty search_path and no PUBLIC/anon execute. |
| Database advisors | Performance advisor clean. Security advisor flags deliberate anonymous-user policies: reviewed as intentional, with auth.uid() ownership and real cross-guest denial verified. [Advisor explanation](https://supabase.com/docs/guides/database/database-advisors?queryGroups=lint&lint=0012_auth_allow_anonymous_sign_ins). |
| Docker | Local Docker unavailable. Actual new multi-stage Compose startup is checked by GitHub CI on the published commit; see deployment status below. |

Live service tests create fictional test guest sessions/snapshots. They are separate from the normal offline test suite and do not access the private fingrid project.

## Browser flow evidence

Desktop in-app Chromium and a 390×844 phone viewport override were used for the configured dist build. Existing browser zoom gave about 354 CSS px at the phone override; this is viewport testing, not a physical Android device.

- Neutral balances before selecting a member; group-specific personas remain separate from the private guest Auth owner.
- English typed transcript: Rahul ambiguity → Sharma selection → ₹900 / three ₹300 shares → explicit confirmation → About reports Private guest backup synced, Mumbai. Actual SQL confirmed 90000 paise, creator priya and three 30000 shares in exactly one snapshot.
- Reload retained the entry and guest backup status. Hindi correction `राशि १२०० रुपये` as Rahul Singh → three ₹400 shares → explicit save, original creator retained and correcting member recorded.
- Hinglish transcript entry converted Hindi script into Latin words; the numeric-format update subsequently converts the amount to 150. A ₹150 preview was cancelled. Saved-only balance for Rahul Singh remained ₹760, excluding the draft.
- Phone: switching to Goa weekend requested its own identity (Asha). A ₹10.01 preview showed Asha ₹5.01 and Kabir ₹5; cancellation did not save it.
- Local JSON export downloaded successfully and contains only the ledger, not Auth session tokens. Browser logs captured no errors. Local missing-copy cloud restoration and conflict replacement are covered with controlled state-machine tests; forced browser storage removal was not executed.

The local test build’s fictional Phase 6 cloud English entry remains at ₹1,200 after correction. Drafts/cancelled phone expenses are absent from the backup. Earlier test data on other origins/browsers was not reset.

## Actual voice: results and limits

Actual microphone checks were attempted with the owner in desktop Chrome. They are not represented as clean full-utterance accuracy passes:

| Mode/surface | Observation | Verdict |
| --- | --- | --- |
| In-app browser, English | Speech service returned a network error before producing words. | Failed service connection; typing retained. |
| Desktop Chrome, English | Real transcript `IPL 900 for a dinner`; confidence review appeared and no automatic save occurred. | Recognition inaccurate; safety gate worked. |
| Desktop Chrome, Hindi | Owner completed and explicitly saved a ₹900 entry with four ₹225 shares; original full transcript was not captured. | Entry/confirmation observed; full Hindi recognition accuracy unverified. |
| Desktop Chrome, Hinglish before romanization | Real result included `ई ऐडेड 150 रुपया`; another turn ended without words. | Does not establish reliable Hinglish accuracy. |
| Desktop Chrome, Hinglish after romanization | Real Latin result `maine dedh sau rupaye diye` remained in transcript review. | Latin-script result observed. Latest numeric formatting is tested separately and must not be falsely described as a newly captured microphone utterance. |
| Physical Android Chrome | No device connected/tested. | Not run. |
| Read-aloud | Removed SpeechSynthesis, output methods and UI controls at the owner’s request. Recognition disposal test ensures no speech output. | Disabled completely. |
| Physical iPhone Safari | Owner selected this device; requested spoken checks have no reported outcome yet. | Unverified. |

A recognition session ending without a result now reports a retry/type message instead of silently returning idle. Browser ASR continues to use en-IN or hi-IN, not a new model. Romanization is deterministic/editable, not translation; unknown words/names may need correction. Hindi mode keeps Devanagari; Hinglish uses Latin letters and digits. Browser speech quality, latency and mixed language handling remain outside an accuracy guarantee.

## Hosting and region

- Repository: https://github.com/priyanshty19/myfingrid-voice-split
- Vercel project: myfingrid-voice-split, team priyansht1999-3115s-projects.
- Production target: https://myfingrid-voice-split.vercel.app
- Git integration: main is production; other branch pushes create protected previews. Production is publicly reachable; preview protection remains enabled.
- Supabase project: jedpanaruusromvzvuzv, dedicated to this prototype, ACTIVE_HEALTHY in ap-south-1 (Mumbai). Source migrations use the actual applied history versions.
- Vercel region setting: bom1 (Mumbai), including tracked vercel.json. There are currently no application server functions. Static CDN delivery, build/control-plane metadata and external browser speech are not guaranteed India-only; this is not a blanket data-residency claim.
- Cloud settings exist only for the production build. Preview/local/Docker main flows remain usable without keys, with an honest Cloud backup not configured status. No service-role/secret key was retrieved or committed.

## Deployment status

Core release was published through native Git sync: production deployment dpl_3NUi6a6rt8HqUvXTcTo2xngg18LT was READY in bom1 for commit 150cd5a04c87347c26ec1da0e2ce92e64aeaa249. Docker/build CI passed on the core branch (run 46036032732). The later group-creation release is recorded below after deployment verification.

## Owner-requested group creation and silent output

- Read-aloud is removed entirely; microphone recognition and editable text remain.
- Simple private group form: name plus 2–20 member names, stable member/group IDs, exact saved structure validation, duplicate/reserved-name checks, idempotent creation, storage snapshot locking and failure preservation. Seed groups remain immutable; at most 50 groups including samples.
- Six focused group tests cover validation, duplicate Rahuls, speaker/payer separation, exact shares, unchanged sample balances, JSONB ordering, persistence, quota/stale writes and custom-group balance queries.
- Local browser: created Weekend test, reloaded, selected Priya, explicitly confirmed ₹10.01 tea; shares ₹3.35/₹3.33/₹3.33 and saved balance ₹6.66. Phone viewports 390×844 and 320×740 checked; duplicate full-name error displayed, no horizontal document overflow at narrow width. Cancelled invalid form without creation. These are viewport checks, not physical device checks.

### Published group release

- Application commit: `643171e569cd3e48a22fa86264e36847260370cf`.
- GitHub CI passed including 58 tests, syntax, build and actual credential-free Docker Compose startup: [branch run](https://github.com/priyanshty19/myfingrid-voice-split/actions/runs/46037695794), [main run](https://github.com/priyanshty19/myfingrid-voice-split/actions/runs/46037812511).
- Native main-push deployment `dpl_DyJwbMEiuzygb29vmGJm8tPLVvEZ` verified READY, production, bom1, exact application SHA, with public alias [live app](https://myfingrid-voice-split.vercel.app). Protected branch preview was also READY at the same SHA.
- Public Chrome browser: created Weekend demo with Priya/Rahul Sharma/Rahul Singh, private backup synced, reloaded, chose Priya, submitted typed Hinglish `Maine dedh sau rupaye chai ke liye diye. Rahul Sharma aur me ke beech barabar baanto.`, saw ₹150 with ₹75 each, explicitly confirmed, reloaded and verified saved chai/balances. Backup again showed synced Mumbai. No captured browser errors. Typed transcript verification does not establish microphone accuracy.
- Read-aloud remains completely removed. Physical iPhone Safari microphone results are unreported; Android Chrome unavailable. Groups are private guest-ledger entries, not shared membership/invitations.
