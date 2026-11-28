# Next phase — one voice entry point across the workspace

Status: implementation and verification record, 28 November 2026. The stages below preserve the original design plan; the delivery notes describe the shipped scope. App-wide command routing and reviewed group/member changes are implemented. The speech lifecycle patch adds capture-confirmed status and bounded recovery; actual iPhone recognition remains unverified. The owner reports that real iPhone Safari microphone input fails. The owner confirms Listening appears but no words arrive; actual capture events and iOS version are pending.

## Outcome and boundaries

One rounded Voice button is reachable from Groups, group details and Activity on phone and desktop. It opens a simple sheet, starts a listening turn directly from the user gesture after the first-use privacy explanation/permission, and accepts a command without first requiring an action or language selection. Preserve myFinGrid branding, glass surfaces, typing and editable previews. Keep read-aloud disabled.

Use a deterministic multilingual command router and the existing expense parser. Supported intent families are group creation, member addition, group navigation, expense addition/correction, saved-balance questions and balance simplification. Unknown requests produce a focused clarification and a few examples. Arbitrary conversation, money movement, authentication and invitations are outside this release.

## Stage 1 — establish and repair the Safari capture path

Code inspection found:
- public/speech.js announces listening before recognition.start() and before any browser audio-start event. The current indicator cannot prove microphone capture.
- public/app.js always calls speech.start('auto'); public/language.js maps auto to hi-IN. Transcript-based language inference happens after ASR and cannot fix incorrectly recognized audio. There is no automatic audio language detection today.
- The app uses browser SpeechRecognition, not MediaRecorder or a hosted transcription endpoint. No app audio file exists to reprocess after failure.
- Vercel allows same-origin microphone use. A feature-detected recognition constructor alone does not establish that the underlying service works.

First reproduce in real Safari on the owner's iPhone: record iOS version, whether Safari is opened directly or inside another app, permission result, recognition error code and which events occur. Keep diagnostic information local, omit audio/transcript from diagnostics, and offer a small copyable status only on error. No remote telemetry is needed.

Implement explicit states: starting, capturing audio, speech detected, processing, transcript review, stopped/error. Enter capturing only on audiostart. Distinguish permission denial, unavailable service, unsupported language, missing audio capture, network failure, silence and timeout. Preserve the draft in every failure case. Keep start directly within the tap handler; stop/abort and invalidate callbacks on cancellation, closure, page hiding and stale turns. Keep bounded listening and a startup watchdog. Prevent duplicate/reentrant starts; do not silently retry forever.

Use the previous successful locale when available and a supported browser/device locale on the first turn. Infer presentation language from returned words as today. If language/service failure occurs, offer a compact contextual English/Hindi retry instead of restoring a permanent language dropdown. Hindi/Hinglish code-switch accuracy remains an actual-device acceptance requirement; locale heuristics cannot promise it.

Check Safari's site microphone permission and Siri availability with the user. WebKit documents the Siri dependency. Do not instruct users to change unrelated settings or assume permission is the only cause. Keep keyboard dictation/typing immediately available.

Exit: actual microphone capture and recognized words observed for English, Hindi and Hinglish on the target iPhone, or each failing mode is explicitly documented. Controlled recognition substitutes do not satisfy this exit.

## Stage 2 — one command sheet and intent router

The voice sheet contains one microphone, Stop/Cancel, visible words, a short text prompt and the current preview. Avoid an action menu or language selection before speaking. Keep existing manual forms reachable. First-use privacy explanation and browser permission may require additional taps. Each subsequent listening turn begins through the same microphone control; seamless automatic reopening is not guaranteed on Safari.

Flow: tap Voice → visible transcript → route intent → ask one missing detail at a time → editable action preview → explicit confirmation → persistence result. Low/unknown confidence always requires Use these words before interpreting. Partial speech results may be displayed but never executed.

Introduce a small public/workspace-voice.js router and conversation state. Reuse createSpeech, prepareWords, VoiceFlow, member-entry helpers and domain validation. Group/member commands run before expense parsing only when explicit action cues identify them. During a clarification, treat the answer as that field rather than a new command unless the user explicitly cancels/switches. An ambiguous intent asks rather than mutating data.

Examples, with equivalent Devanagari tests:
- “Create a group called Goa trip with Priya, Rahul Sharma and Rahul Singh.”
- “Goa trip naam ka group banao. Priya, Rahul Sharma aur Rahul Singh ko add karo.”
- “Add Asha Rao and Kabir Sen to Goa trip.”
- “Goa trip kholo.”
- “In Goa trip, I am Priya. Rahul Sharma paid 900 rupees for dinner. Split equally between Rahul Sharma, Rahul Singh and me.”
- “Goa trip mein mujhe kitna dena hai?”
- “Goa trip ke balances simplify karo.”
- “Change the selected dinner expense to 1200 rupees.”

Group creation previews its name and removable member chips. Ask for missing group name/members. Resolve list connectors and spoken punctuation conservatively; show new proper names for correction instead of fuzzy substitution. Reject duplicate full names and ask for full names when the command cannot distinguish people. The creator need not be a member merely to draft a group; resolve “me” to an explicitly supplied name before saving.

Member addition resolves the target group exactly, clarifying duplicate/unknown group names. Show existing and proposed new members with 2–20 total members. A new person named in an expense triggers a question about adding that person; never create membership silently. New membership and an expense are separate reviewed actions in the first release. A user may speak both intentions together, but the sheet stages them in order and shows what remains unsaved.

Keep speaker and payer distinct. Ask “Who’s adding?” only when required for an expense or a personal balance answer. Remember the member per group/session; freeze identity for a draft. Full-name clarification remains mandatory for the two Rahuls. Names are ledger labels, not authenticated identities.

Route navigation and balance/simplification requests without a save operation. Balance questions read only validated saved records. Correction by a spoken description/date requires exact selection when multiple expenses match. Destructive reset/delete and recording payments remain outside voice commands for this release.

## Stage 3 — safe group membership and shared confirmation

Existing commitGroup creates groups but does not add members. Existing custom-group validation reconstructs IDs from the original member ordering and fixes seed group definitions; simply pushing a new name into a stored group is unsafe.

Before member addition, introduce a versioned ledger schema with stable group/member identifiers and an immutable membership-add command. Migrate schema 1 without changing historical expense IDs, participant IDs, shares, creators or applied request IDs. Add group versions for stale membership drafts. Append new member IDs using the addition request ID, independent of display order; never regenerate existing member IDs. Existing historical shares stay unchanged when membership changes.

The cloud ledger constraint currently accepts schema 1 only. Delivery order: deploy a backward-compatible constraint accepting validated-version envelopes 1 and 2, retain owner RLS/CAS, then ship a client that reads 1/2 and writes 2. Keep the same local-storage key so old records can be migrated, preserve the original raw snapshot for recovery, and perform a migration write only through normal snapshot checks. An old client must preserve unreadable newer data rather than overwrite it. Test offline use, local migration, cloud restore and conflicts. Rollback must use a schema-2-capable client; do not roll back to a schema-1-only writer after migration.

Use typed action drafts for create group, add members and expense changes. Each gets a stable request ID and reviewed expected snapshot; membership changes also check group version. Use one preview/confirm controller with existing domain-specific validation. Save only the previewed action. Button confirmation or a fresh exact action-specific phrase (“confirm group”, “confirm members”, existing “confirm expense” and tested Hindi/Hinglish equivalents) can commit. A command containing its own confirmation cannot save in that listening turn. Generic yes/haan never commits.

Do not introduce transactional claims across multiple actions. If a group saves and the following expense fails, show “Group saved; expense not saved” and keep the expense draft. Repeated callbacks/retries must not duplicate either action. No draft transcript/audio is added to cloud backups; confirmed ledger state continues through the existing private guest backup.

## Stage 4 — release evidence

Automated: multilingual intent routing, intent collisions, name boundaries, newlines/connectors, duplicate groups/names, missing fields, unsupported commands, pronouns, payer/speaker separation, edited previews, fresh confirmation, cancellation, replay, stale group versions, failed writes, migration and unchanged exact split mathematics. Speech substitutes cover startup/audio/speech events, missing callbacks, errors, late callbacks and teardown; label these as substitutes.

Browser: phone and desktop create-group → review/correct names → confirm → add member → confirm → add expense → edit shares/fields → confirm → balances → correction → reload. Include cancellation at every mutation and a failed save with successful retry. Verify controls with keyboard, large text, long names, safe areas and the iPhone software keyboard.

Real devices: iPhone Safari first, desktop Chrome and Android Chrome where available. Speak one group command and one expense in English, Hindi and Hinglish, then test clarification and confirmation. Record actual browser/OS, words heard, parsed result and failures. Do not label a mode supported solely because typed transcripts pass.

Run syntax checks, complete tests, production build, credential-free Docker CI, branch preview and GitHub main → Vercel release checks. Verify deployed SHA and the Mumbai configuration. Update README, command examples, working guidance, privacy notes and build log.

## Optional transcription replacement if Safari remains unreliable

Treat audio capture → transcription → command interpretation as separate layers. A MediaRecorder fallback would capture audio but still need a speech-to-text engine. A multilingual hosted STT endpoint can feed this same deterministic parser without adding an LLM. It requires a separately chosen provider, verified processing region/retention, usage budget, authenticated guest limits, server-side credentials, supported Safari audio format, size/time limits and a revised recording/privacy notice. Do not silently enable paid inference or route audio outside the owner's India-region preference. Keep Docker and the main screen usable without keys.

No provider or recording fallback is selected or enabled in this plan. A browser-only release should make its observed speech limitations clear.

## Sources checked 28 November 2026

- WebKit: Safari recognition uses Siri's speech engine; Siri availability is a documented prerequisite: https://webkit.org/blog/11648/new-webkit-features-in-safari-14-1/
- SpeechRecognition events distinguish service start, audio capture and detected speech: https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition
- Starting recognition and invalid-state errors: https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/start
- Repo evidence: public/speech.js, public/app.js, public/language.js, public/auto-language.js, public/domain.js, public/storage.js, vercel.json and supabase/migrations/20261127161829_private_guest_ledger.sql.

## Implementation delivery notes

- Implemented WorkspaceFlow using the existing expense conversation, one primary Voice button and contextual group/member previews. Supported commands include create group, add members, navigate, saved balances, simplify and expense correction. Group previews support rename/add/remove commands and inline editing.
- A listening turn starts directly from Voice after first-use consent; follow-up turns use Speak. Browser permission/recognition restrictions still apply. English, Hindi and Hinglish transcript paths and controlled recognition are verified separately from real microphone accuracy.
- Schema 2 is created only on confirmed membership addition. Existing IDs/shares remain unchanged; new IDs append by stable group prefix/index because membership removal/reordering is unsupported. No speculative membership event log is stored. The source snapshot remains intact until validated persistence succeeds; failed writes preserve legacy raw data.
- Applied the backward-compatible Mumbai check constraint accepting schema 1 and 2, before releasing the client. Owner RLS, CAS RPC and size limits are unchanged. No accounts/invitations or shared ledgers added.
- Typed/multilingual command and browser verification is recorded in BUILD_LOG.md. Actual iPhone Safari microphone recognition still requires the owner's device check; hosted STT remains an unselected option.
