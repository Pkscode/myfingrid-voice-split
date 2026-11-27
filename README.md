# myFinGrid Voice Split

An independent, MIT-licensed voice expense-splitting prototype in development. It is separate from the private myFinGrid application.

**Status:** Phase 5 refines the responsive phone/desktop interface and prepares Vercel hosting. Phase 4 implements English, Hindi and Hinglish expense commands, speaker selection, browser speech input and optional readback. The same editable transcript works with typing, device dictation or external Wispr Flow. No embedded Wispr API, speech model download, secret keys or shared backend are required.

Choose a fictional group member, describe the expense, answer one clarification at a time, review identities and exact equal shares, then explicitly confirm. Selecting a member supplies conversational context and attribution. It does **not** authenticate that person or restrict access. Accounts, invitations and shared records remain a separate milestone.

## Development

Use Node.js 22+. No package installation, environment file, accounts or secret keys are required. From the repository directory, run `npm start` and open http://localhost:8080. Stop with Ctrl+C. The development server binds to all interfaces; use only on a trusted development network. Docker Compose publishes the same address on loopback only.

```sh
npm start
npm test
npm run check
npm run build
docker compose up --build
```

Run `npm run check`, `npm test` and `npm run build` for syntax, domain/conversation/speech/storage/server tests and a static build. [GitHub CI](https://github.com/priyanshty19/myfingrid-voice-split/actions) runs these on Node 22 and starts the actual Docker Compose app without secrets. Docker is unavailable on the development machine; container startup is verified in CI. The repository includes the required `docker-compose.yml` and `Dockerfile`.

The Docker/local Node server exposes `/health` and serves only public web assets. `npm run build` writes a static copy to `dist/`; `npm start` serves `public/`. Local checks used Node 26. Optional `PORT` is documented in `.env.example`; no environment file is needed.

## Hosting and the required Docker file

For the judges, clone this public repo and run:

```sh
docker compose up --build
```

Then open `http://localhost:8080`. No keys, accounts or environment file are needed. The health endpoint is `http://localhost:8080/health`. Stop with `docker compose down`.

**Yes, this app can also be hosted on Vercel.** `vercel.json` selects a static site, runs `npm run build` and publishes `dist/`. Docker and Vercel use the same browser app. Vercel hosting is an additional demo URL; it does not replace the Docker setup required by the hackathon. The Node server/health endpoint are part of Docker/local startup, not the static Vercel output.

The owner selected **Prepare deployment only**: no Vercel project or deployment was created. See [hosting instructions](docs/HOSTING.md) for the exact import settings and release checks. Data stays in each browser/origin; a Vercel URL will start with fictional samples, independently of localhost data.

## Interface

Groups, Activity and About are reachable on phone and desktop. The desktop workspace keeps its group sidebar and a two-column ledger at wide widths. Phones use the group list, one floating Add expense action and frosted bottom navigation. The myFinGrid mark/favicon keep their original asset proportions; glass surfaces have readable, opaque fallbacks.

The expense preview puts identities, shares and **Confirm and save** before voice tools. **Edit details** opens populated manual fields and invalidates the old preview. **Edit words or type a command** reveals the transcript at preview; low/unknown confidence opens it automatically. Readback and external dictation guidance are under **Voice options & dictation**. No extra selection screens or financial features were added.

## Voice entry and identities

Open **Add expense**. The first entry in each group asks **Who’s adding this expense?** Choose or say a member’s name. The selection lasts for the current page session and stays separate from the payer. “I”, “me”, “maine” and “मैंने” refer to this selected member. The historical `you` identifier is displayed as **Guest member**. Before selection, balances remain neutral. Switching identity or group requires finishing or explicitly cancelling an active draft.

The language selector changes clarification/readback language and browser recognition locale: English uses `en-IN`; Hindi and Hinglish use `hi-IN`. Screen controls stay in English. All three transcript styles are accepted in every mode; mixed-script speech recognition is browser-dependent. This is a bounded command parser, not an unrestricted conversational model. Unsupported wording asks for clarification or manual entry.

For Priya in Flatmates, try:

> Rahul Sharma paid ₹900 for dinner. Split equally between Rahul Sharma, Rahul Singh and me.

Preview: Added by Priya; Paid by Rahul Sharma; Rahul Sharma, Rahul Singh and Priya each share ₹300. See [command examples and limitations](docs/COMMANDS.md) for Hindi, Hinglish, numbers, corrections and balances.

**Start microphone** first explains external speech processing, then requests browser permission. Every turn starts from that button; listening stops after 30 seconds. **Stop listening** requests final words; **Cancel entry** discards the draft. Low or unavailable confidence requires checking the editable transcript and choosing **Use these words**, or its distinct spoken equivalent in a new turn. **Enter details manually** uses the same validation, preview and save path.

Save only from a complete preview, using **Confirm and save** or a fresh turn saying exactly `confirm expense`, `खर्च सेव करो` or `kharcha save karo`. Generic yes/haan never saves. A microphone result containing an expense cannot save it. Select an expense to correct it through a new preview. New entries record the selected member as creator; corrections preserve that creator and record the correcting member. Historical entries without attribution show **Added by not recorded**.

Balance questions use validated saved entries only, excluding drafts. Participants and equal-split intent are required; omitted participants never mean everyone. Dates default to today in IST; other/ambiguous dates require an explicit YYYY-MM-DD or the manual date field.

## Speech privacy and device limitations

Browser recognition and synthesis may send audio/text to an external service and may need internet access. The app does not record or store audio. Typed transcripts and unsaved drafts stay in page memory; confirmed descriptions and identities stay in this browser’s local storage. Microphone permission normally requires HTTPS or localhost. Unsupported browsers and denied permissions retain typing/manual entry.

Wispr Flow is optional external dictation into the same text box. Select Hinglish explicitly in Wispr for Romanized Hindi. This app does not call a Wispr API or supply an API key. Readback needs an installed matching English/Hindi voice; otherwise the prompt remains visible as text.

Automated speech doubles verify lifecycle/error handling, not recognition accuracy. Desktop in-app Chromium browser flows and narrow viewport checks passed using typed transcripts. Actual spoken input/readback on desktop Chrome and Android Chrome were **not tested**; no human audio/Android device was available. Do not treat these simulations as evidence of real English/Hindi/Hinglish recognition accuracy. See [verification notes](docs/PHASE_4_VERIFICATION.md).

## Simplify balances

Open a group, then expand **Simplify balances** under Group balances. It suggests who can pay whom to settle that group while preserving each member’s exact net amount. Suggested payments can route money between different members. No money moves, no payment is recorded and no expense is changed.

The deterministic algorithm produces at most one fewer payment than the number of members with nonzero balances. It does not claim the globally smallest possible number of transfers. Every amount uses integer paise. Suggestions are hidden when saved data is unreadable or another tab changes it; load the latest data before viewing a new plan.

## Local data

Data uses only `myfingrid-voice-split:v1` in this browser’s local storage. No account or shared server is involved. About & privacy contains JSON export and a separately confirmed reset affecting only this app. Unreadable saved data is preserved and exported as its original text for recovery; new saves are blocked until recovery/reset.

Failed writes keep the preview and do not change the in-memory ledger. A changed storage snapshot blocks stale saves. Web Locks coordinate this app’s saves across tabs where supported; fallback snapshot checks cannot make local storage a transactional database. Unsaved drafts are kept only in memory and are lost on page reload.

## Design and provenance

The interface follows myFinGrid’s moss, white and champagne visual direction with independently written HTML/CSS/JavaScript. Private app code and history were not copied. At the owner’s subsequent request, the actual myFinGrid logo and favicon are included under `public/assets/brand/`; see its provenance notes. System fonts avoid external requests. Splitwise’s documented group-and-expense flow informed the simpler navigation; no Splitwise assets, screenshots, personal data or code are included. See [design notes](docs/DESIGN_NOTES.md).

The initial commit contains the previously uncommitted standalone scaffold plus repository setup, foundation work and this visual revision. Development used AI assistance. Tests verify the supported behaviors; real-device speech accuracy remains unverified.

## Project map

- `public/`: interface, exact money/ledger logic, multilingual parser, voice state machine, storage and browser speech adapter.
- `server.mjs`, `scripts/`: static server and check/build scaffolding.
- `test/`: ledger, multilingual conversation, speech lifecycle, settlement and server tests.
- `Dockerfile`, `docker-compose.yml`: credential-free container setup, startup verified in GitHub CI.
- `.github/workflows/checks.yml`: syntax, test, build and container startup checks.
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md), [build log](docs/BUILD_LOG.md) and [agent guidance](AGENTS.md).

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Source is licensed under [MIT](LICENSE). Source: [priyanshty19/myfingrid-voice-split](https://github.com/priyanshty19/myfingrid-voice-split). Vercel deployment is prepared but deliberately unpublished, per the owner’s Phase 5 selection.
