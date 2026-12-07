# AGENTS.md

Guidance for AI coding agents working on **OpenLMS**.

## Vision & Goals

OpenLMS is a **personal, local-first, AI-taught LMS** built as a stripped-down native macOS fork of Canvas LMS. Instead of a multi-tenant university platform, it is a fast single-learner study environment running natively on your Mac (`OpenLMS.app` — Swift/WebKit + local Homebrew Postgres, Redis, and Ruby 3.4; no Docker, no Electron, no cloud dependencies).

**The core model: you are the student; AI agents are the faculty.**

- **Default to the learner experience.** Opening OpenLMS drops you directly into your student workspace—no sign-in screens, no institutional clutter, and no teacher/admin edit controls exposed to the learner.
- **Course authoring & scheduling live behind the AI Teacher.** Rather than manually creating courses, tweaking due dates, or editing assignments, you tell the AI Teacher what you want to learn and on what timeline. A coordinated network of agents designs the syllabus, builds modules (pages, notes, papers, slide decks), creates assignments and quizzes, populates your calendar, and decides whether requested schedule or curriculum changes are warranted.
- **Real grading & feedback loop.** When you submit work (text, code, or uploaded PDFs/documents), the AI faculty reads the submission against the assignment rubric/prompt, annotates where helpful, leaves actionable feedback, and records a real grade in the gradebook.
- **Canvas primitives, not Canvas bloat.** Reuse Canvas's battle-tested course, module, assignment, Classic Quiz, calendar, submission, and gradebook data models. Do not maintain institutional/enterprise subsystems, and do not depend on closed Instructure cloud microservices.

## How We Build (Design Principles)

1. **Local-first & zero-friction.** Everything runs on `127.0.0.1` with data persisted in `~/Library/Application Support/OpenLMS`. Avoid Docker assumptions, cloud telemetry, login ceremonies, and external SaaS dependencies.
2. **Strip institutional baggage.** Actively remove or keep disabled university-only features (SIS, Blueprint courses, Outcomes/Mastery, Analytics Hub, Account/Course Reports, Conferences, ePortfolios, multi-tenant cron jobs, non-English locales, Datadog/Sentry/Kinesis/Pendo).
3. **Preserve the Student vs. AI-Faculty boundary.** Keep the learner UI read/submit-focused (student permissions). Course creation, content authoring, calendar mutations, and grading belong to the AI faculty layer via structured APIs/tools.
4. **Replace cloud-only Canvas features cleanly.** Where upstream Canvas relies on proprietary external services (e.g., New Quizzes LTI, CanvaDoc/DocViewer, IgniteAI), use native Canvas equivalents (e.g., Classic Quizzes) or build lightweight local replacements.
5. **Optimize for a fast native Mac app.** Favor native Swift/WebKit (`desktop/`), Ruby 3.4 YJIT, cached classes, on-demand background jobs (`script/openlms/worker.rb`), and minified production JS bundles over heavyweight dev infrastructure.
6. **Keep changes focused and verifiable.** Scope each PR to one cohesive problem or feature. Never commit local runtime configs (`config/*.yml`), logs, tokens, or compiled build artifacts.

## Working in This Repo

Read [OPENLMS.md](OPENLMS.md) for the native runtime layout, ports, and setup flow.

### Local Commands (Native macOS — No Docker)

Always load the local environment before running Ruby, Rails, or Yarn commands:

```bash
source script/openlms/env.sh
```

| Task | Command |
|---|---|
| **Run web server** | `script/openlms/run web` (set `OPENLMS_RELOAD=1` for live Ruby reload) |
| **Run backing services** | `script/openlms/run postgres` / `script/openlms/run redis` |
| **Rails console** | `bundle exec rails c` |
| **Build native Mac app** | `desktop/scripts/install-app.sh` |
| **Compile optimized assets** | `script/openlms/setup assets` |
| **Ruby tests / lint** | `bin/rspec <path>` / `bin/rubocop <path>` |
| **JS tests / lint / types** | `yarn test <path>` / `yarn check:biome` / `yarn check:ts` |

### Key Directories

- `desktop/` — Native Swift + WebKit `OpenLMS.app` shell and installer
- `script/openlms/` — Local environment, setup, service runner, on-demand job worker, token provisioning
- `config/openlms/` — Local config templates (rendered into gitignored `config/*.yml`)
- `app/` & `lib/` — Rails models, controllers, REST `/api/v1` & GraphQL APIs, business logic
- `ui/` & `packages/` — React frontend components and shared packages

### Commits & PRs

- Keep commit messages short, clear, and focused on *why* the change is being made.
- Keep PRs scoped to a single cohesive change and include concrete verification steps (commands run and live local checks when touching UI/runtime behavior).
- **Before & after screenshots are required for any PR that touches a UI surface** (web views, React components, CSS/theming, layout, navigation, or `desktop/` `OpenLMS.app` UI/chrome):
  - Capture **Before** (base branch / prior state) and **After** (your change running locally in `OpenLMS.app` or `http://localhost:3939`) screenshots for every affected UI surface and embed them inline in the PR description (e.g., a `| Before | After |` Markdown table under `## Visual Proof`).
  - Upload screenshots to GitHub (PR attachment or Gist raw URL) so they render directly in the PR. **Never** commit PR-only screenshots into the branch, and **never** use unrendered local file paths.
  - For a brand-new UI surface with no prior state, note `N/A (new surface)` in the Before cell and include the After screenshot(s).
  - Do not consider a UI PR complete or ready for review until the before/after screenshots are visible in the PR.
