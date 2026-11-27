# Hosting and Docker startup

Phase 5 prepares deployment only. No live Vercel URL/project has been created. The public GitHub repository is the source the judges can run independently.

## Judges: Docker Compose

Requirements: Git and Docker with Compose. From a clean checkout:

```sh
git clone https://github.com/priyanshty19/myfingrid-voice-split.git
cd myfingrid-voice-split
docker compose up --build
```

Open `http://localhost:8080`. The main screen and complete typed flow require no secret keys, account or environment file. Browser speech uses supported browser services, not an application API key. Unsupported speech retains typing/manual entry.

`docker-compose.yml` builds the root `Dockerfile` and publishes the app on the host’s loopback port 8080. Node runs as a non-root user with a read-only container filesystem, no extra capabilities and no-new-privileges. Confirmed expenses stay in the visitor’s browser storage, not a container volume. `/health` returns `{"ok":true}`. Stop from another terminal with `docker compose down`.

[GitHub Actions](https://github.com/priyanshty19/myfingrid-voice-split/actions) runs syntax checks, all tests, static build and actual Docker Compose startup without secrets. Docker is not installed on the development machine; local checks must not be described as local Docker execution.

Compose’s localhost address is for local evaluation. For microphone use from another device, use an HTTPS hosting URL; browsers normally block microphone access on plain HTTP network addresses. Do not expose a development server as a production host.

## Optional public demo: Vercel

Vercel serves this application as static HTML/CSS/JavaScript. No framework migration, shared database or API key is needed. It publishes the same `public/` assets copied by the build, rather than starting this repository’s Docker Compose stack.

Prepared settings in `vercel.json`:

| Setting | Value |
| --- | --- |
| Repository | `priyanshty19/myfingrid-voice-split` |
| Framework preset | Other (`framework: null`) |
| Root directory | Repository root |
| Build command | `npm run build` |
| Output directory | `dist` |
| App secrets | None |

When deployment is separately authorized, import the repository in the intended Vercel account/team, review these settings and create a preview/staged release. Test the exact commit before making it the public demo. Preserve the Docker files in GitHub: the hosting URL supplements, rather than replaces, the required reproducible repository setup.

Vercel’s static output contains the web app, not `server.mjs`; `/health` belongs to the local/Docker Node server and is not a Vercel endpoint. Local `.vercel` metadata and environment files are ignored and must stay out of Git/Docker/upload contexts. No token belongs in this public repository.

Official configuration reference: [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json).

## Before publishing a demo

- Run `npm run check`, `npm test`, `npm run build` and wait for Docker CI on the exact commit.
- Check the hosted main screen and brand assets without authentication/application secrets.
- Add a fictional expense, clarify Rahul, check identities/shares, explicitly confirm, reload, correct and cancel. Test phone/desktop navigation and storage failure recovery.
- Verify microphone/privacy permission and actual English/Hindi/Hinglish transcription/readback on the target Chrome/Android devices. Controlled substitutes are not speech accuracy evidence.
- Record commit, deployment URL, access mode and checks actually run. Publish/promote only within the owner’s explicit hosting scope.

The demo remains fictional and device-local. Each URL/origin has separate storage, so localhost data does not appear on Vercel. Member selection is not authentication; accounts/invitations/shared records remain future work. Hosting does not copy any local browser ledger to a server.
