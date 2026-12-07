# OpenLMS

OpenLMS is a stripped-down, single-user fork of [Canvas LMS](https://github.com/instructure/canvas-lms)
for one person studying on their own Mac. It runs natively (no Docker, no Electron)
and opens from the Dock in a native macOS WebKit app, already signed in.

## Install

```bash
script/openlms/setup             # one time: brew deps, gems, node packages, database, optimized assets
desktop/scripts/install-app.sh   # compiles native Swift/WebKit OpenLMS.app (~484 KB), pins it to Dock
```

The app can also run the setup itself on first launch if it finds nothing set up.

## How it runs

```
OpenLMS.app (Native Swift + WebKit, desktop/, ~484 KB)
 ├─ script/openlms/run postgres   Postgres 17 on 127.0.0.1:54329 (32 MB buffers, no replication worker)
 ├─ script/openlms/run redis      Redis on 127.0.0.1:63799 (64 MB in-memory LRU, no disk snapshots)
 ├─ script/openlms/run web        Canvas (Puma + Ruby 3.4 YJIT + cached classes + minified JS) on 127.0.0.1:3939
 └─ script/openlms/run jobs       Single-process non-forking worker spawned on demand (0 MB idle, exits after 120s)
```

- **Your data stays put.** Database, uploaded files, logs and per-install secrets live in
  `~/Library/Application Support/OpenLMS`. Deleting the app keeps your data.
- **Auto sign-in.** Setup issues an API token for your account. On launch the app trades
  it for a browser session through `GET /login/session_token`, so you never see a login form.
- **Clean shutdown.** Quitting the app stops every service it started (plus any running
  on-demand job worker). If a port is already open when you launch, the app reuses it and
  leaves it running on quit.
- **Logs.** `~/Library/Application Support/OpenLMS/logs/` (`desktop.log`, `web.log`,
  `jobs.log`, `postgres.log`, `redis.log`). Menu: **OpenLMS → Open Logs**.
- **Live Ruby development.** Class caching is enabled by default for fast responses; set
  `OPENLMS_RELOAD=1` (and optionally `OPENLMS_LOG_LEVEL=debug`) while editing Ruby files.

## What was trimmed from upstream Canvas

- **4 institutional plugins removed:** `academic_benchmark`, `account_reports`,
  `moodle_importer`, `respondus_soap_endpoint` (keeping `simply_versioned` and `qti_exporter`).
- **Institutional backend subsystems removed:** Account Reports, Analytics Hub, Course Reports,
  Conferences (BigBlueButton/Wimba), ePortfolios, Microsoft Sync, Smart Search, Canvas Career /
  Horizon, AWS Translation, telemetry/profiling initializers (Datadog APM, Kafka, StatsD,
  Prosopite, Marginalia, Sentry, LiveEvents Kinesis sink), and all 35+ multi-tenant periodic
  cron jobs.
- **69 institutional frontend feature bundles removed** from `ui/features/` & `ui/featureBundles.ts`
  (SIS import, Blueprint courses, Outcomes/Mastery, Collaborations, Conferences, ePortfolios,
  K5 dashboard, Theme Editor, Brand Configs, Pendo, Auth Providers, etc.).
- **Locales trimmed to English** (`config/locales/` shrunk from 128 MB to ~106 KB) and
  minified production JS bundles (`webpack-production`, ~45 MB vs 286 MB dev).
- **Repo CI/Docker/cloud slop removed:** Jenkinsfiles, Dockerfiles, docker-compose configs,
  `inst-cli/`, `build/`, `.github/`, cloud service `.example` templates.
- **Clean learner navigation:** Institutional tabs (Outcomes, Conferences, Collaborations) and
  global Admin/Instructure Help clutter hidden from the sidebar.

## Running without the app

```bash
script/openlms/run postgres &
script/openlms/run redis &
script/openlms/run web &
open http://localhost:3939
```

Every Canvas CLI command needs `source script/openlms/env.sh` first (Ruby 3.4 + YJIT,
Yarn 1, `PGGSSENCMODE=disable`, ports, secrets).

## Layout

| Path | What |
|---|---|
| `script/openlms/` | `env.sh`, `setup`, `run`, `worker.rb`, `ensure_tokens.rb` |
| `config/openlms/` | local config templates (`database`, `redis`, `logging`, `dynamic_settings`, etc.) |
| `config/environments/development-openlms.rb` | local Rails performance tuning (cached classes, lean middleware) |
| `config/initializers/openlms_jobs.rb` | on-demand background job worker trigger |
| `desktop/` | native macOS Swift/WebKit shell (`Sources/*.swift`, `scripts/install-app.sh`) |
| `mcp/` | zero-dependency Faculty MCP server for AI agents (`mcp/bin/openlms-mcp`, see [mcp/README.md](mcp/README.md)) |
