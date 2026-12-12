# CLAUDE.md

Project context. It contains no tasks: instructions arrive through the conversation.

## What this is

Personal investment portfolio manager, single user, 20+ year horizon. It records transactions, computes the monthly contribution from target weights, tracks a separate speculative bucket, and prepares the data for the Spanish income tax return (Renta).

**It never executes orders.** Every trade is placed manually on the platform and recorded here.

**The web is the main surface.** The `atlas` console (`apps/cli`) is the maintenance tool: data entry and correction, `check`, backups and restore, export, `admin`, `synth`, and a few JSON reports (`positions`, `lots`, `tax`, `m720`, `m721`, …) so that Claude can diagnose a ledger without the web. New views and simulations go in the web, not in the console (`docs/cli.md`).

User: Spanish tax resident. Platforms: MyInvestor (index funds, core), Trade Republic (gold ETC and directly held bitcoin, core) and Interactive Brokers Ireland (one cash account, the bucket). Planned integrations, in this order: IBKR (Flex Web Service), Trade Republic (CSV export, no official API) and MyInvestor (Excel/PDF). Cash is recorded by hand.

## Documents

- `docs/specification.md` — full functional and technical specification. The reference.
- `docs/business-rules.md` — domain rules and Spanish tax mechanics the app implements.
- `plan-financiero.md` — the user's personal investment plan. **Private, git-ignored, never in the repo.** Docs reference it as "rule N of the plan" or "P1/P2/P3".
- `.specify/memory/constitution.md` — project constitution (Spec Kit). Principles every spec, plan and task must respect.
- `specs/NNN-<name>/` — per-feature Spec Kit artefacts (`spec.md`, `plan.md`, `tasks.md`, …).
- `docs/data-schema.md` — the ledger file format (bucket layout, line envelope, event types, migrations). `docs/adr/` — architecture decision records.
- `docs/dependencies.md` — the closed dependency budget.
- `docs/prompts/` — handoff prompts, one per feature, written by the high-level assistant for the implementing assistant.
- `docs/statements/` — structural description of each broker export format (no real data), input for the planned `StatementSource` adapters (importers).
- `docs/fiscal-questions.md` — tax criteria applied by Atlas (there is no tax advisor) and the doubts that remain; each one becomes a `Settings` value or a note in `business-rules.md`.

## Spec-driven development (GitHub Spec Kit)

The project follows [GitHub Spec Kit](https://github.com/github/spec-kit). Scaffolding lives in `.specify/`; the skills are installed under `.claude/skills/speckit-*`.

- Flow per feature: `/speckit-specify` → `/speckit-clarify` (optional) → `/speckit-plan` → `/speckit-tasks` → `/speckit-implement`. `/speckit-constitution` amends the constitution; `/speckit-analyze` and `/speckit-checklist` are quality gates.
- `docs/specification.md` is the **product-level** specification (the whole system). Spec Kit specs are **feature-level** slices derived from it; when they conflict, update `docs/specification.md` and the constitution first.
- **Spec Kit does not create git branches** (feature state is tracked in the git-ignored `.specify/feature.json`). Branches follow git flow: one spec `specs/NNN-<name>/` ↔ one branch `feature/NNN-<name>` created by hand from `develop`.
- **Spec Kit artefacts (constitution, specs, plans, tasks) are documents: Spanish prose, English identifiers**, like everything under `docs/`. Templates under `.specify/templates/` stay untouched in English.
- `.specify/feature.json` and `.claude/settings.local.json` are git-ignored; everything else under `.specify/` and `.claude/skills/` is committed.

## Language

- **Everything technical is in English**: code, identifiers, comments, commit messages, branch names, file names, infrastructure, this file.
- **Documents under `docs/` are in Spanish** (prose). Identifiers, field names and code inside them stay in English.
- Conversation with the user is in Spanish.

## Portfolio nomenclature

Two books. They never mix in any calculation, view or metric.

| Book | Spanish name | Contents | Main metric |
|---|---|---|---|
| `core` | Cartera principal / núcleo | Four asset classes: `equity` (RV), `fixed_income` (RF), `gold`, `crypto` | Deviation from target weights |
| `bucket` | Cubo especulativo | Small, separate account for speculating, tinkering and learning. Rich tracking: theses, charts, comparisons against the index | Performance vs. index |

Target weights apply **across the whole core**. The bucket is a *budget* (a fixed share of the monthly contribution), never an allocation. Total net worth = core + bucket + cash held in the investment accounts, always shown broken down. Bank cash (the emergency cushion) is out of scope (ADR-0004).

## Stack

| Layer | Choice |
|---|---|
| Frontend | Static SPA with Vite (Solid), served from S3 through CloudFront. Cloud-only (ADR-0035): signs in with Google, reads the ledger from the API and writes directly with `If-Match`; no local queue and no ledger on the device; nothing is shown offline |
| Backend | Lambda (Node) with Function URL (no API Gateway). TypeScript everywhere, domain in a shared package. ADR-0001 |
| Data | S3 only. One `ledger/ledger.jsonl` event log (transactions + account/asset catalogue + `settings_changed`), `schema_version` per line, migrated on load, explicit `compact`. Loaded whole into memory; conditional writes (`If-Match`). ECB FX history stored verbatim. The S3 ledger is the single source of truth (ADR-0035). ADR-0002, ADR-0006, `docs/data-schema.md` |
| Auth | Sign-in with Google, verified by our own Lambda; no Cognito. Authorization-code flow with PKCE, with the Lambda as the OAuth client; session is our own signed cookie. Allow-list of `{sub, email}` in SSM. ADR-0027. The console has no access of its own to the API (only administration with short-lived AWS credentials and MFA), and every session can be closed at once from Ajustes (ADR-0037). Contract in `docs/api.md` |
| Scheduling | EventBridge Scheduler |
| Email | SES in `eu-west-1`. The shared account may already be out of the sandbox, so the sending role is restricted by IAM to Atlas's sender and the user's address. The recipient has one source, `terraform.tfvars` (outside the repo), from which Terraform writes the SSM parameter the Lambda reads and the IAM condition; never in the repo or `Settings`. No amounts by default, with an opt-in switch in SSM. ADR-0028, ADR-0034 |
| Secrets | SSM Parameter Store standard tier (free), not Secrets Manager |
| Infrastructure | Terraform |
| Domain | Own subdomain (value lives in `terraform.tfvars`, outside the repo), CNAME to CloudFront, ACM certificate in us-east-1 |

**Cost constraint:** minimum cost with a budget alarm (ADR-0028), not "always-free indefinitely" — the cloud layer costs an estimated ≈ $0.01-0.05/month, covered by AWS credits while they last and paid afterwards; a single Budgets alarm, `atlas-cost`, fires at $1, measured on the cost before credits **and filtered by the `project=atlas` cost-allocation tag** (ADR-0034) (an alarm that stays silent while credits last protects nothing). Before introducing a new service, verify its cost stays minimal at this scale.

## Code architecture (ADR-0007)

Monorepo with npm workspaces, **hexagonal architecture** with a pure functional core:

```
packages/domain    pure core: types, money, events, projections, FIFO, tax, use cases, PORTS (interfaces). No I/O, no runtime npm deps.
packages/access    pure rules of the access to the API: allow list, signed payloads, ID token checks, the sessions mark. Imports only domain.
packages/adapters  port implementations: S3/file/memory LedgerStore, price sources, ECB FxRateSource, SES Notifier. AWS SDK lives only here.
apps/cli           Maintenance console over a local file; reaches S3 only as administration (the web is the main surface).
apps/api           Lambda Function URL behind CloudFront (/api/*): verifies the Google token at sign-in, issues its own session, composes domain + adapters.
apps/web           Vite SPA; uses domain to project/simulate the ledger it reads from the API.
apps/jobs          Scheduled Lambdas run by EventBridge Scheduler (ECB, prices, email, backups, integrity); compose domain + adapters. Nothing imports apps/jobs.
infra/             Terraform.
```

Dependency rule: `domain` imports nothing; `access` imports only `domain`; `adapters` imports `domain` and `access`; apps import them; neither `domain` nor the web reaches `access` (enforced by architecture tests). Ports: `LedgerStore`, `PriceSource`, `FxRateSource`, `Notifier`, `Clock`, `RandomSource`; `StatementSource` and `DocumentStore` are planned (importers) and do not exist yet. New integrations (banks, broker APIs) are new adapters, never domain changes. Use cases live in `domain/usecases` and receive ports as parameters.

Messages: the domain speaks English; one catalogue `code → sentence` for errors, warnings, findings and remote failures lives in `packages/domain/src/messages/` behind `@atlas/domain/messages` (off the web boot path). Each surface hands it its `Voice` (`apps/cli/src/output/voice.ts`, `apps/web/src/format/messages/voice.ts`: names, figures, dates, privacy mask) and an entry may carry a remedy per surface. A new code needs one entry; `tests/messages.test.ts` fails until it has one, and no entry formats a figure itself.

## Working on a feature (for implementing assistants)

The user directs the project with a high-level assistant that writes decision rounds, ADRs and the handoff prompts in `docs/prompts/`. **Implementing assistants build features from those prompts.** Rules:

1. **Read before coding**, in this order: `CLAUDE.md`, `.specify/memory/constitution.md`, `docs/adr/README.md` (then every ADR the prompt cites), `docs/data-schema.md`, the relevant sections of `docs/specification.md` and `docs/business-rules.md`, and the prompt itself.
2. **Decisions are already taken.** Do not re-open an accepted ADR, change the data schema, or pick a different library "because it is better". If the docs are ambiguous, contradictory, or block you: **stop, write the questions in `specs/NNN-<name>/questions.md`, and report** — do not guess on anything fiscal or structural.
3. **Follow Spec Kit**: `/speckit-specify` → `/speckit-clarify` (if needed) → `/speckit-plan` → `/speckit-tasks` → `/speckit-implement`, artefacts in `specs/NNN-<name>/` (Spanish prose, English identifiers). Show `spec.md` and `plan.md` to the user before writing code.
4. **Branch** `feature/NNN-<name>` from `develop`; enable hooks with `git config core.hooksPath .githooks`; Conventional Commits in English, one subject line, atomic; open a PR to `develop` using the template; never push to `develop` or `main`.
5. **Package names**: `@atlas/domain`, `@atlas/access`, `@atlas/adapters`, `@atlas/cli`, `@atlas/api`, `@atlas/web`, `@atlas/jobs`. Node 22+ (`.nvmrc`), ESM, strict `tsconfig` (ADR-0007). Dependencies only from `docs/dependencies.md`.
6. **Definition of done**: per change, run only the tests it needs (`npx vitest run --project <affected>`, `npx tsc -b`, `npx biome check .`, plus `npm run build -w @atlas/web` if it ends in the web and `npm run test:infra` if it touches `infra/`), once and waiting for the end. **The full battery (`npm run test:all`) runs once per batch of PRs on `develop`, not per PR**, under `flock -o ~/.cache/desbaste-gradle.lock` (the lock shared by the machine so only one heavy battery runs at a time). `test:all` runs the main suite and `test:infra` (3 workers) at the same time: about 6 min instead of 15 (memory low point measured on this machine: 4.7 GB free). `packages/domain` at 100% line and branch coverage in `money/`, `projections/`, `tax/`, `informative/` and `dates/` (where a bug moves money or tax) and ~90% elsewhere (constitution VII), `packages/access` and `apps/api/src/access` at 100% (security), Biome clean, architecture test green (`domain` imports nothing), docs updated where behaviour changed, PR checklist honestly filled.
7. **Fixtures** live in `tests/fixtures/<source>/` and are **synthetic**: real file format, fake values (invented ISINs, account ids like `U0000000`, round amounts). Real statements never enter the repo.
8. **ADRs**: an implementer may propose one (status `Propuesta`, via `/adr`) but never accept it; the user decides.

## Where things live

| What | Where |
|---|---|
| Repository | `~/personal/atlas/atlas-portfolio-tracker`. The main folder always stays on `develop`; nobody runs `git switch` in it. |
| Worktrees | `.claude/worktrees/<branch-or-task>`, inside the clone and git-ignored. None outside the clone: `../atlas-wt-*` and `../atlas-portfolio-tracker-NNN` are retired. |
| Private inputs | `~/personal/atlas/privado/` (`statements/`, `ui-refs/`, `capturas/`, `reviews/`). A sibling of the repository, never inside it, never committed. |
| Secrets and credentials | `~/.config/atlas/` (or `$XDG_CONFIG_HOME/atlas/`), directory `700`; `secrets.json` `600` (ADR-0031); `admin.json` names each environment for administration. |
| Local Terraform files | `~/personal/atlas/privado/terraform/<env>/terraform.tfvars` per environment; bootstrap state at `~/personal/atlas/privado/terraform/bootstrap/<part>/terraform.tfstate`, one per part (`account`, `dev`, `prod`) (ADR-0034). |
| Agent scratch files | The session scratchpad, with the branch or task name in the file name. |

`~/projects/atlas-portfolio-tracker` and `~/projects/atlas-private` are compatibility symlinks to the repository and the private folder; do not use them in new documents.

## Private inputs (outside the repo)

Real statements, screenshots and anything personal live in `~/personal/atlas/privado/` (never committed):

- `~/personal/atlas/privado/statements/myinvestor/`, `.../ibkr/`, `.../trade-republic/` — raw exports, used only to learn the format when writing parsers and synthetic fixtures.
- `~/personal/atlas/privado/ui-refs/` — screenshots the user likes, as layout references for Round 7.

## Domain traps

Errors that go unnoticed for years. Details in `docs/business-rules.md`.

1. **A transfer between funds is NOT a sell followed by a buy.** It keeps the original acquisition date and cost. Modelling it as sell+buy silently breaks taxation.
2. **Lots, never aggregated positions.** Lots are a projection computed from transactions, never stored; the current position is a derived query. FIFO needs lot-level detail.
3. **Money in decimal, never floating point.** `Money`/`Quantity`/`Price`/`FxRate` wrap vendored `big.js`; amounts are strings in JSON; round only at fiscal output and display, half-up, once per transaction (ADR-0005).
4. **Always store the original amount, currency and the ECB rate as published** (currency units per EUR, all decimals, plus its date) for the fiscal date; `eur = amount / fx_rate`. Converting to EUR and discarding the original loses information the tax agency requires (ADR-0013).
5. **No tax calculation may depend on market prices.** Prices are informational. Taxation comes exclusively from the ledger.
6. **Corporate actions are first-class transactions** with their own lot-transformation logic. No manual patches on the database.
7. **The own ledger is the source of truth.** Broker statements are for reconciliation, not for feeding the system.
8. **The ledger is append-only.** Transactions are never edited or deleted; "edit" = `reversal` + corrected transaction (ADR-0003). Reversing an event that later events consumed is **rejected** (rectify the dependants first). Amounts are serialised as strings in JSON, never as JSON numbers.
9. **Fiscal date depends on asset type** (`trade_date` for listed securities, `value_date` for funds, configurable, ADR-0013); the wash-sale window is **two months for securities admitted to trading**, **one year for those not admitted**, **two months by default for funds and money-market funds, foreign ones too** (criterion #2, the user's decision of 2026-11-03: a defensible reading, not a certainty, and aggressive for a foreign fund with no listing; the doubtful section keeps showing the figure with one year, and it only ever warns, never blocks), and **one year after the sale only (never before it) for direct crypto**, art. 33.5.e) read literally (criterion #2, medium certainty; the user has yet to confirm it). All of it is per-asset-type configuration (`wash_sale_window`), never a constant; certainty per criterion in `docs/fiscal-questions.md`.
10. **Loader rejects newer schema versions; `append` never re-serialises existing lines.** An old client must never rewrite a newer ledger.

## Design principles

- **Every derived value must be recomputable** from the ledger.
- **Nothing hard-coded that should be configurable**: thresholds, target weights, frequencies, recipients.
- **Fail safe**: if a price source goes down, show the last known value with its age marked. Never interpolate or estimate silently.
- **Manual entry is never removed.** Automatic import is convenience; the system must be fully functional without any automatic source.
- **Compartmentalisation**: core and bucket never mix in calculations or metrics. The bucket appears in total net worth, never in the core's target-weight calculation. Two bounded exceptions (constitution III): tax output and the 720/721 reporting thresholds aggregate both books per taxpayer, always labelled as a fiscal total; and total net worth plus the bucket's weight over it (rule 18) aggregate them as a budget control, always broken down.
- **20-year survival over technical elegance**: few dependencies, open formats, data exportable at any time.

## Code conventions

### Git

- **Git flow with plain git commands**: `main` (production), `develop` (integration), `feature/*`, `fix/*`, `release/*`, `hotfix/*`. Merges with `--no-ff`. The `git-flow` extension is not used.
- **Merge a PR only with every check green**: `gh pr checks N --watch --fail-fast` must exit 0 (or `gh pr checks N --json state` shows only `SUCCESS`) before `gh pr merge`. Waiting for "no pending" is not enough: a red check also stops being pending.
- **Pull requests are mandatory.** No direct push to `main` or `develop`.
- **Conventional Commits**, brief, imperative, in English, subject line only whenever possible:
  - `feat(ledger): add fund transfer event`
  - `fix(fifo): fix lot ordering on equal dates`
  - `test(tax): cover the two-month rule`
- Atomic commits: one conceptual change per commit.
- **No AI tool may appear as co-author or be mentioned in commit messages, bodies, footers or PR descriptions.**
- Ask the user before installing tools, extensions or packages, and before committing or pushing.
- Enforced mechanically: `.githooks/commit-msg` and `.claude/hooks/check-git-commit.py` reject non-conforming messages; `.githooks/pre-commit` runs `gitleaks`. Enable per clone with `git config core.hooksPath .githooks`.
- New architecture decisions: use the `/adr` skill (`docs/adr/template.md`, index in `docs/adr/README.md`). Pending rounds of decisions live in `docs/decision-roadmap.md`.

### Environments

- `dev` (branch `develop`) and `prod` (branch `main`), two stacks in **one AWS account the user already owns and shares with other projects** — no AWS Organization, no member accounts (user decision 2026-09-25, ADR-0034). Isolation is by policy, not by account: `atlas-<env>-` names, `project=atlas` and `env=<env>` tags, `/atlas/<env>/` in SSM, one Terraform state key and one permissions boundary per environment, and data-bucket and state-bucket policies that deny every principal outside their environment; the state bucket also admits the user's administration principal, which applies the bootstrap. `dev` stays idle (distribution disabled and toggled only through a deploy variable in the pipeline, schedules disabled, synthetic data only). The residual risk against account administrators is accepted and written in ADR-0034.
- **Build once, promote.** The artefact deployed to production is the same one validated in dev.
- **Production data never in dev.** Synthetic data generator in the repository.

### Tests

Priority by damage if they fail:

1. FIFO engine and lot transformations per corporate action
2. Currency conversion by value date
3. Two-month rule
4. Monthly contribution split
5. Statement parsers (contract tests against anonymised sample files versioned in the repo)

Mandatory edge cases: several lots with the same date, fractions, reverse split with cash-in-lieu, repurchase exactly at the two-month boundary, partial transfer.

### Logging

| Level | Use |
|---|---|
| `ERROR` | Needs intervention: failed import, reconciliation mismatch |
| `WARN` | Degradation: price source down, stale price, threshold nearly hit |
| `INFO` | Business events: transaction recorded, contribution computed, email sent |
| `DEBUG` | Execution detail, disabled in production |

- Structured JSON logs with `request_id` to correlate across Lambdas.
- **Never log amounts, positions, balances or account identifiers**, nor tokens, email addresses or Google `sub` identifiers (ADR-0028, row 16; ADR-0027). CloudWatch is less protected than the database.
- Retention: 30 days in production, 7 in dev.

### Security

- **Never store broker credentials.** Secrets in SSM Parameter Store as `SecureString`: the read-only IBKR Flex token, the Google OAuth client secret and the session signing key (ADR-0027). Price source API keys (ADR-0031): locally, in a configuration file outside the repository; in the cloud, in SSM. Secret values never pass through Terraform: a versioned script run with the environment's admin role creates and rotates them; Terraform only references their ARNs, and the plan and deploy roles cannot read them (ADR-0034).
- Private S3. Atlas has an SPA bucket and a data bucket per environment, plus one Terraform state bucket for the account; **Atlas creates no CloudTrail bucket** (it uses the account's trail, if any, or the 90-day event history, ADR-0034). The one that matters here is the **data bucket, which is never a CloudFront origin**. Its bucket policy denies object access and listing to every principal except that environment's Atlas roles (API, jobs, admin); it is reachable only by them and, always with short-lived credentials and MFA independent of Google, by the administration operations defined in ADR-0026, ADR-0027, ADR-0032 and ADR-0034. Only the SPA bucket is served, through CloudFront with Origin Access Control. The API Lambda itself is reached only through CloudFront, under `/api/*` (ADR-0028).
- Least-privilege IAM: one role per Lambda.
- **No third-party analytics, no external CDNs, no remote fonts.** Everything from the own origin. Strict CSP.
- Validation always on the backend. The frontend is convenience, not a security control.
- Committed lockfile, `npm audit` in CI, explicit dependency budget: every new package needs a justification.

### Infrastructure

- Terraform for every AWS resource. Nothing created by hand in the console, **except the exceptions declared in ADR-0028 and ADR-0034**, each with its withdrawal condition: the CloudFront flat-rate plan subscription is a versioned, idempotent AWS CLI script in the repo, retired once the Terraform provider supports it; the bootstrap (`infra/bootstrap/`) is Terraform **per environment inside the shared account** (plus an account part), with its own state kept locally outside the repo, **re-applied by hand every time `infra/bootstrap/` changes — `dev` first, then `prod`** (a PR-template checkbox requires it), and it also activates the `project` cost-allocation tag — a manual step only if the account turns out to belong to someone else's organization; **secret values never pass through Terraform**: a versioned script, run with the environment's admin role, creates and rotates them; the Google OAuth client per environment and any concurrency quota request are documented manual steps.
- Remote state in S3 with locking.
- `terraform plan` on the PR, `apply` only after approval.

## Documentation

- ADRs in `docs/adr/` (status Propuesta / Aceptada / Reemplazada) for relevant architecture decisions.
- Data schema documented in the repository, including the lot-transformation logic for every corporate action type.
- Every recorded corporate action keeps its documentary source (issuer URL or PDF).

## Phases

Order matters: the Phase 1 data model must support Phase 5 from day one.

0. Validation (access, statement formats, scraping feasibility)
1. **Ledger** — data model, transaction entry, positions, FIFO, transfers, corporate actions
2. Monthly contribution — split, deviations, thresholds
3. Bucket — theses, open positions, metrics against the index, charts
4. Automation — scheduled Lambdas, emails, prices
5. Tax engine — consolidated FIFO, currency, two-month rule, aggregated output
