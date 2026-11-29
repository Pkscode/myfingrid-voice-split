# Phase 4 verification — 27 November 2026

Historical Phase 4 record. See [Phase 6](PHASE_6_VERIFICATION.md) for later real desktop speech attempts, Latin/numeric Hinglish output, private cloud tests and deployment status.

## Automated

`npm test` covers exact money and equal-share conservation; 2,000 varied ledger/settlement cases; group isolation; creator/corrector validation and historical compatibility; English/Hindi/Hinglish/mixed-script commands; amount words and Indian units; ambiguous/unknown/repeated names; explicit participants and equal intent; dates; per-group identity and pronouns; early/generic/uncertain/stale/duplicate confirmations; cancellation; correction versions; failed-write retry; corruption/quota/denied storage; snapshot conflicts; server isolation and credential-free startup.

Speech uses controlled Recognition/Synthesis/clock substitutes for en-IN/hi-IN locale selection, low/missing confidence, duplicate results, late callbacks after stop/close/language change, timeout, denied permission, missing microphone, no speech, network errors, unsupported recognition, stop-final words and readback cleanup/missing voices. These prove lifecycle behavior, not speech accuracy.

Syntax and static build run locally. Docker is not installed locally. GitHub Actions runs the full suite/build and actual `docker compose up --build -d`, with health, screen and asset requests, without any secrets. The published commit's checks are the release record.

## Browser flows actually checked

In-app Chromium at desktop and phone viewport sizes (1280×900 and 390×844 overrides; existing browser zoom yielded about 354 CSS px for the phone):

- Initial group balances neutral; first entry asks speaker identity. Priya selection, Rahul ambiguity, explicit Sharma selection, ₹900 with three ₹300 shares.
- Switch blocked while a draft exists. Explicit save, reload and creator attribution preserved. Reload clears persona selections.
- Hindi correction to ₹1,200 with Rahul Singh as corrector; original creator Priya retained, payer still Rahul Sharma, three ₹400 shares.
- Hinglish `Maine dedh sau rupaye chai ke liye diye. Rahul Sharma aur me ke beech barabar baanto.` → ₹150 with two ₹75 shares. Cancel leaves ledger unchanged.
- Hinglish balance answer for Priya uses saved records only. Choosing Goa weekend requires a new speaker selection (Asha).
- Phone manual form preview ₹100.01 → Asha ₹50.01/Kabir ₹50; cancellation leaves data unchanged.
- Privacy notice appears before requesting microphone permission; Keep typing remains available.
- Phone preview/actions remain reachable through dialog scrolling, no horizontal page overflow. Desktop preview works. Captured browser error log was empty.

Fictional `Phase 4 dinner` remains in this browser's local ledger at ₹1,200 after its verified correction. It is not committed as a source fixture. Existing local data was not reset.

## Real speech device checks — NOT RUN

| Mode | Desktop Chrome microphone | Android Chrome microphone |
| --- | --- | --- |
| English (`en-IN`) | Not run | Not run |
| Hindi (`hi-IN`) | Not run | Not run |
| Hinglish (`hi-IN`, best effort) | Not run | Not run |

No human audio source or Android device was available in this session. Actual voice recognition accuracy, audible pronunciation, installed Hindi voices, device permission prompts, keyboard/safe-area behavior and physical-phone performance remain unverified. The in-app Chromium typed flow and controlled substitutes do not replace these checks.

Before a live demo, on each target device: allow microphone after the privacy notice, speak identity and each guide example, inspect/edit recognized words, answer an ambiguous Rahul prompt, review all shares, start a fresh turn for confirmation, reload, then correct/cancel. Also test denied permission, no speech, Stop listening, the 90-second held timeout (30 seconds for legacy non-held turns) and closing while listening. Report the browser version, actual transcript and any failure; never claim universal Hinglish support.
