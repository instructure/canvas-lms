# OpenLMS

OpenLMS is a fork of [Canvas LMS](https://github.com/instructure/canvas-lms)
for one person studying on their own Mac. It runs natively (no Docker) and
opens from the Dock, already signed in.

## Install

```bash
script/openlms/setup            # one time: brew deps, gems, node packages, database, assets
cd desktop && npm install && npm run install-app   # builds OpenLMS.app, adds it to the Dock
```

The app can also run the setup itself on first launch if it finds nothing set up.

## How it runs

```
OpenLMS.app (Electron, desktop/)
 ├─ script/openlms/run postgres   Postgres 17 on 127.0.0.1:54329
 ├─ script/openlms/run redis      Redis on 127.0.0.1:63799
 ├─ script/openlms/run web        Canvas (puma) on 127.0.0.1:3939
 └─ script/openlms/run jobs       delayed_job worker
```

- Your data (database, uploaded files, logs, secrets) lives in
  `~/Library/Application Support/OpenLMS`. Deleting the app keeps it.
- Sign-in: setup issues an API token for your account. On launch the app trades
  it for a browser session through `GET /login/session_token`, so you never see
  a login form.
- Quitting the app stops every service it started. If a port is already in use
  (you ran `script/openlms/run web` yourself), the app reuses that service and
  leaves it running.
- Logs: `~/Library/Application Support/OpenLMS/logs/` (`desktop.log`, `web.log`,
  `jobs.log`, `postgres.log`, `redis.log`). Menu: OpenLMS → Open Logs.

## Running without the app

```bash
script/openlms/run postgres &   # in separate terminals, or with &
script/openlms/run redis &
script/openlms/run web &
script/openlms/run jobs &
open http://localhost:3939
```

Every Canvas command needs `source script/openlms/env.sh` first (Ruby 3.4,
Yarn 1, ports, secrets).

## Layout

| Path | What |
|---|---|
| `script/openlms/` | env, setup, service runner, token bootstrap |
| `config/openlms/` | config templates copied into `config/` by setup |
| `desktop/` | Electron shell (`src/main.js`, `src/services.js`) and app installer |
