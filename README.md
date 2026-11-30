# Monitor Livestream

The NestJS service in `src/` is the product: it serves the livestream-admin Monitor Livestream pages on `http://127.0.0.1:8765` and ships as a Windows installer.

Requirements: Node 24.

```powershell
npm ci
npm run dev        # watch mode; Swagger UI at http://127.0.0.1:8765/docs
npm test
npm run package -- --env=dev   # build/installer/LiveQC-Setup-<version>-dev.exe (needs Inno Setup 6)
```

`--env` is required (`dev`, `uat` or `prod`). The build writes that environment's `ALLOWED_ORIGINS` and `AUTO_LIVES_BACKEND_URL` from `scripts/package/environments.json` to `environment.json` and the installer ships it beside the executable; an environment without values fails the build. `npm run package` downloads mpv 0.42.0 and an LGPL FFmpeg build at pinned versions, checks their sha256 (cached in `build/downloads`), and ships them with their licenses in `mpv\`, `tools\` and `licenses\` beside the executable. To change a version, edit `DOWNLOADS` in `scripts/package/stage-tools.mjs` and `scripts/package/THIRD-PARTY-NOTICES.txt` together.

The installed executable runs as a supervisor: it starts a hidden copy of itself as the worker (`LIVE_QC_WORKER=1`) and restarts it 5 s after a crash. A clean exit (code 0) ends the supervisor too; a taken port (code 78) is retried once after the same delay and ends it when the port is still taken; and more than 5 crashes in 10 minutes make it give up (restarts are logged to `logs/live-qc.log`). `npm start` and tests run the service directly.

Settings come from the shell environment, then `.env` in the data folder (`.env.example` lists them), then (installed only) `environment.json` beside the executable, then built-in defaults (a blank value counts as unset; an unreadable `environment.json` logs an ERROR and the defaults apply). The data folder is the repo root when run from source, `%LOCALAPPDATA%\LiveQC\data` when installed. The API contract is [docs/contract/live-qc-api.md](docs/contract/live-qc-api.md), with the generated [docs/openapi/live-qc.json](docs/openapi/live-qc.json) (`npm run openapi:export`).

Every route under `/api/v1` except `GET /health` needs `Authorization: Bearer <token>`. The token lives in `access_token.json` in the data folder (created on the first start); the admin gets it through the pairing page `/pair` (contract, Security). For curl or Swagger "Authorize", copy it from that file.

Docs: [docs/tong-quan-he-thong.md](docs/tong-quan-he-thong.md) (Vietnamese overview of the service, livestream-admin and livestream-backend).

## Python tool

The service replaced a Python tool (`livestream_qc/`, `server.py`, `web/`). It is no longer in the tree; code comments that cite `livestream_qc/*.py` refer to it as of `master` f84ae25, which the service is ported from.
