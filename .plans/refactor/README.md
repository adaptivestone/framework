# Framework Refactor

Status = directory. Move a file to change its status.

`done/` shipped · `active/` in flight · `queued/` next · `later/` v6 + far horizon

## Tracks & dependencies

```
v5 (done/) ──→ ┬──→ codegen track ──[AST front-end SHIPPED]──→ v6 cutover (later/)
               │    P1n AST replaced ghost+regex; v6 = drop skipWrap / boot-fallback
               │
               ├──→ docs / skill track ─────────────→ publish
               │    docs-sweep ✅ (re-swept 06-22) · doc additions ✅ · generator + llms.txt ← TODO
               │
               └──→ polish (independent) ───────────→ any order
                    [rate-limiter-lazy ✅] [cache-drivers ✅] [test-helpers ✅]

5.8 (queued/) ──────→ OpenAPI response contracts (P1q phase 3) ──→ v6 removes ordinary `res`

Bun support (shipped 5.4.0) ──→ ongoing floor/latest CI certification
                                native adapters remain separate

v5.2.x · 5.3.0–5.3.3 · 5.4.0 ─→ shipped
5.4.1 (shipped) ────→ optional-i18n declarations + model/validation typing
                      + request/auth/rate-limit/cache fixes
                      └──→ npm + GitHub release published 2026-09-11
5.4.2 (shipped) ────→ session-race/i18n/boot-order/cache/parser fixes
                      + createuser --token + Sentry 11 / vitest 5 peers
                      └──→ npm 2026-10-01, GitHub release 2026-10-03
5.5.0 (shipped) ────→ coded/translatable error contract + middleware errors via registry
                      + health endpoints, log redaction, hashSecret, createEnv
5.5.1 (shipped) ────→ Auth/Role subclass return type + generateToken race 400
                      + oxc-parser ^0.153.0 peer, mongoose 9.11 lock
5.6.0 (shipped) ────→ route validators built at boot + per-method route matching
                      + single-write recovery/verify, NaN TTL, RateLimiter arrays
                      + oxc-parser ^0.156.0 peer, i18next 26.5 types, Biome 2.6
5.6.1 (shipped) ────→ 5.6 review fixes + test-database teardown + mediaTypes map
                      + oxc-parser >=0.156.0 <1, i18next 26 || 27, Biome 2.6.7
                      + ValidationError declaration under skipLibCheck: false
5.7.0 (shipped) ────→ typed HttpResponse returns + response writer + transformResponse
                      + error codes on framework error bodies (P1q phases 0–2)
5.7.1 (shipped) ────→ no password hash at start + framework-owned File type
                      + dependencies in range, oxc-parser ^0.160.0, Biome 2.6.9
5.7.2 (shipped) ────→ CLI stops on SIGTERM/SIGINT (this.signal, stopGracePeriodMs)
                      + one CLI startup-failure report + config/mongo options/cliOptions
                      + yup: Object.prototype-named keys stripped, not a 500
5.7.3 (shipped) ────→ zod issues get i18n params + yup OpenAPI bounds
                      + CLI stop handlers from the Cli constructor
                      + a middleware rejecting without a reason stops the request
5.7.4 (shipped) ────→ the runCluster primary exits under pm2 fork mode
5.7.5 (shipped) ───→ credential revocation, Role validation and safer logs
                      + multipart limits, JSON decoding and token indexes
5.7.6 (prepared) ───→ migration lock renewal, deployment option and index diagnostics

Blocking: docs-sweep re-sweep ✅ done → llm-skills generator now unblocked
          P1q is active: phases 0–2 shipped in 5.7.0; Phase 3 (OpenAPI) is next, as 5.8
          Version labels: 5.6.0 took the validators-at-boot change (PR #77), so
            work labelled v5.6 / v5.7 in queued/ lands in the next minors
          OpenAPI response contracts (5.8) start after 5.7.0; no dependency on P1m
          v6 cutover blocked by all v5.1 active + queued work
          Bun support shipped in 5.4.0 — floor/latest certification continues in CI
          node-adapter blocked by v6 — and is what unlocks HTTP/2 (stock node:http2,
            NOT a native-engine payoff; Express as listener is the only blocker)
          drop-express blocked by node-adapter
```

## Visual roadmap

```mermaid
flowchart LR
    Foundation["✅ v5 foundations"] --> Patch["✅ 5.2.x–5.3.x shipped"]
    Patch --> Released["✅ 5.4.0: i18n defaults + email modules + Bun"]
    Released --> Unreleased["✅ 5.4.1 shipped: declaration + validation + security fixes"]

    Unreleased --> Patch542["✅ 5.4.2 shipped: review fixes + peer updates"]
    Patch542 --> Minor550["✅ 5.5.0 shipped: error contract + health + redaction"]
    Minor550 --> Patch551["✅ 5.5.1 shipped: consumer review fixes"]
    Patch551 --> Minor560["✅ 5.6.0 shipped: validators at boot + routing fix"]
    Minor560 --> Patch561["✅ 5.6.1 shipped: review fixes + peer ranges"]
    Patch561 --> Responses["✅ 5.7.0 shipped: typed responses + error codes"]
    Responses --> Patch571["✅ 5.7.1 shipped: no hash at start + own File type"]
    Patch571 --> Patch572["✅ 5.7.2 shipped: CLI signals + Mongo options"]
    Patch572 --> Patch573["✅ 5.7.3 shipped: zod params + yup bounds + CLI signals"]
    Patch573 --> Patch574["✅ 5.7.4: cluster primary exits under pm2"]
    Patch574 --> Patch575["✅ 5.7.5 shipped: credentials, roles, logs and request bodies"]
    Patch575 --> Patch576["5.7.6 prepared · migration locks and index diagnostics"]
    Patch576 --> OpenAPI["⏸ 5.8 OpenAPI response contracts"]

    BunRelease["Bun stable release with fix"] --> BunSupport["✅ Bun support — shipped 5.4.0"]

    Unreleased --> I18nV5["⏸ P1y i18n audit + types + runtime"]
    I18nV5 --> I18nV6["◌ v6 namespace + selector defaults"]

    Foundation --> Codegen["✅ AST codegen"]
    Codegen --> V6["◌ v6 cutover"]
    V6 --> NodeAdapter["◌ Node adapter"]
    NodeAdapter --> DefaultNode["◌ Node adapter default"]
    DefaultNode --> DropExpress["◌ Express removed"]

    Foundation --> Docs["🔄 docs + LLM skills"]
    Docs --> Publish["◌ publish pipeline"]

    Patch --> Params["✅ params validation"]
    Unreleased --> Metrics["⏸ metrics seam"]
    Unreleased --> Logging["⏸ logging facade + Pino"]
    Logging --> Observability["◌ traces + correlation"]
    Metrics --> Observability

    OpenAPIGen["✅ OpenAPI generator"] --> MCP["◌ MCP surface"]
```

`✅ done` · `🔄 active` · `⏸ queued` · `◌ later`

For an interactive, collapsible view of any plan, render its Markdown with
[Markmap](https://markmap.js.org/docs/packages--markmap-cli):

```sh
npx markmap-cli .plans/refactor/queued/i18n-contracts-and-tooling.md \
  -o /tmp/framework-i18n-plan.html
```

Add `--watch` while editing. The HTML is intentionally written outside the
repository; Markdown remains the reviewed source of truth.

## Index

### active/

| File                                                           | Ref | Summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [llm-skills](active/llm-skills.md)                             | P1h | Doc additions ✅ (15-recipes, 16-anti-patterns). Still TODO: skill generator + `llms.txt` + `npx skills add` publish pipeline (no `skills/` dir or `llms.txt` in docs repo yet). docs-sweep ✅ now unblocks this. Note: docs `npm run build` already regenerates `static/llm-context.md` via `scripts/generate-llm-context.js`. ~1.5 d.                                                                                                                                                                      |
| [universal-http-responses](active/universal-http-responses.md) | P1q | **Typed response bridge.** Phases 0–2 shipped in 5.7.0: `HttpResponse` json/text/bytes/stream/redirect/empty/native descriptors returned by handlers; every framework response and error-registry result written by `ExpressResponseWriter`; `transformResponse` `Server` option; error codes on framework error bodies; `Auth`/`Home`/`Health` return their responses (transitional bridge for overrides, removed in v6). Next: Phase 3 OpenAPI (5.8), Phase 4 files. Legacy `res` coexists; removed in v6. |

### queued/

| File                                                               | Ref      | Summary                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [async-middleware](queued/async-middleware.md)                     | P1m      | **Async middleware contract — v5.6 opt-in, v6 flip.** `static contractVersion = 2` (default 1): v2 = `middleware(ctx)`, return→continue / `HttpResponse`→P1q writer / throw→error registry; v1 keeps the Express bridge. Built-ins stay v1 through v5 (subclass safety); v6 flips default, drops v1, lands with static-middleware-cutover. Co-designed with P1q. |
| [openapi-responses](queued/openapi-responses.md)                   | P2a-resp | **Response-contract/OpenAPI phase of P1q.** Merge typed handler outcomes with structural validation/middleware/error responses; optional Standard-Schema `responses:` map is authoritative for body schemas. Never fabricate schemas from syntax-only AST data.                                                                                                  |
| [metrics-seam](queued/metrics-seam.md)                             | P1s      | **Observability Phase 1 — metrics.** No-op-default metrics API plus automatic HTTP RED/runtime metrics, an optional Prometheus exporter, and `/metrics`; strict cardinality rules throughout.                                                                                                                                                                    |
| [logging-facade-and-pino](queued/logging-facade-and-pino.md)       | P1z      | **Vendor-neutral logging + Pino.** Lock a framework-owned structured logger/Error contract in v5.x, then cut `IApp.logger`, config, Sentry and tests from Winston to a Pino-backed sink runtime in v6; LogTape remains a conformance-gated future option.                                                                                                        |
| [http-engine-spike](queued/http-engine-spike.md)                   | Spike    | **Native HTTP engine go/no-go.** Benchmark ladder in `benchmark/engines/`: Express baseline → `NodeAdapter` prototype (= P3 preview) → uWS → minimal Rust engine (napi vs UDS child-process, gated on uWS numbers). Pre-agreed thresholds; informs keep/skip P2c, P3 timing, and whether a native adapter joins the P3/P5 adapter family. Nothing ships.         |
| [email-normalization](queued/email-normalization.md)               | Auth     | **Case-insensitive user email.** Review finding #6: normalize on write and lookup (recommended) or a case-insensitive collation; collision report + migration first. Behavior change — release timing (minor vs v6) to be decided.                                                                                                                               |
| [i18n-contracts-and-tooling](queued/i18n-contracts-and-tooling.md) | P1y      | **Typed, auditable i18n for framework + projects.** Missing/unused/coverage checks, generated autocomplete, large-catalog selector mode, isolated runtime instance/backend seam; additive v5 foundation and v6 framework-namespace cutover.                                                                                                                      |
| [app-upgrade-findings](queued/app-upgrade-findings.md)             | Backlog  | **Findings from app upgrades after 5.7.0.** What two app-upgrade reports raised and 5.7.0 did not fix: per-request rate limits, duplicate-key 409, Health `checks()` and instance info, one error-code list, logging redaction, test-harness options. Grouped by area, with the decisions still open.                                                            |

### later/

| File                                                            | Ref                 | Summary                                                                                                                                                                                                                                          |
| --------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [simple-model-api](later/simple-model-api.md)                   | Types / persistence | Future `getSimpleModel()` alongside `getModel()`: generated plain contracts and a separate compilation boundary; hook-aware routing and explicit bypass policy to investigate.                                                                   |
| [static-middleware-cutover](later/static-middleware-cutover.md) | P1f                 | v6: drop instance schema getters, remove `skipWrap` + `process.exit(0)` (= P1j Phase 5). v5.x bridge ✅ (P1j Phase 1). Note: the AST boot/ghost fallback was already deleted in v5.0.0 (P1n), so Phase 7 is partly done.                         |
| [observability](later/observability.md)                         | P2b                 | **Observability phases 2+.** OTel traces, log correlation, Sentry, health/readiness, diagnostics channels and profiling after the P1s metrics foundation.                                                                                        |
| [performance](later/performance.md)                             | P2c                 | find-my-way, fast-json-stringify.                                                                                                                                                                                                                |
| [mcp-surface](later/mcp-surface.md)                             | P2d                 | Full MCP server (read + write). Now unblocked — the `toJsonSchema` seam + registry walk shipped with [openapi-generator](done/openapi-generator.md).                                                                                             |
| [jobs-module](later/jobs-module.md)                             | P2e                 | **Abstract durable jobs module + drivers.** At-least-once delivery state, bounded retry/backoff, dead letters, idempotency guidance, and P1s metrics. Redis/custom drivers stay optional; no silent no-op or memory fallback for durable queues. |
| [node-adapter](later/node-adapter.md)                           | P3                  | Drop Express router. Blocked by v6.                                                                                                                                                                                                              |
| [default-node-adapter](later/default-node-adapter.md)           | P4                  | NodeAdapter as default.                                                                                                                                                                                                                          |
| [drop-express](later/drop-express.md)                           | P5                  | Edge-compatible, Express gone. Blocked by P3+P4.                                                                                                                                                                                                 |
| [mongo-er-diagram](later/mongo-er-diagram.md)                   | Side                | Issue #11.                                                                                                                                                                                                                                       |
| [select-projection-typing](later/select-projection-typing.md)   | Side                | Type `.select(...)` results to the projected fields (typing track). Object-form first; fixture-gated.                                                                                                                                            |

### done/

- [5.6.0 review verification and fixes](done/review-5.6-fixes.md) — ships in 5.6.1: all 25 findings assessed; confirmed defects fixed, diagnostic CLI arguments preserved with secret metadata. Node 977/977, Bun 951/951, type/lint/package gates passed. Separate from the 5.7 HTTP work.

| File                                                                         | Ref          | Summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [model-init-errors](done/model-init-errors.md)                               | INS-91       | Automatic index build failures, previously swallowed by Mongoose, are logged from the model `index` event (models and their discriminators) with name and MongoDB diagnostic; no second `init()`, startup stays asynchronous, autoIndex honored.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [release-5.7.6](done/release-5.7.6.md)                                       | Release      | Prepared 2026-12-21. Strict deployment flag, renewable migration locks and index error reporting.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [release-5.7.5](done/release-5.7.5.md)                                       | Release      | Published 2026-12-20. Credential revocation, shorter recovery links, token indexes, Role validation, log masking, multipart limits and UTF-8 decoding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [release-5.7.4](done/release-5.7.4.md)                                       | Release      | Released 2026-12-06: version 5.7.4 (the `runCluster` primary closes its own IPC channel once its workers stop, so under pm2 fork mode it exits with its own code instead of being killed at the timeout). All gates pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [release-5.7.3](done/release-5.7.3.md)                                       | Release      | Published to npm and GitHub 2026-12-06: version 5.7.3 (zod issues get yup-compatible i18n `params`; the yup OpenAPI export keeps bounds, `format` and `pattern`; the CLI installs its SIGTERM/SIGINT handlers in the `Cli` constructor; a middleware rejecting without a reason stops the request). All gates pass.                                                                                                                                                                                                                                                                                                                                                                        |
| [release-5.7.2](done/release-5.7.2.md)                                       | Release      | Published to npm and GitHub 2026-11-29: version 5.7.2 (the CLI stops on SIGTERM/SIGINT with per-command `stopGracePeriodMs`; a CLI startup failure is logged once; `config/mongo` `options` + `cliOptions`; yup keys named like `Object.prototype` members no longer answer 500), rate-limiter-flexible 11.6.2. All gates and CI pass.                                                                                                                                                                                                                                                                                                                                                     |
| [cli-lifecycle](done/cli-lifecycle.md)                                       | 5.7.2        | Implemented 2026-11-29, ships in 5.7.2: the standalone CLI handles SIGTERM/SIGINT (`this.signal`, per-command `stopGracePeriodMs`, exit 143/130, an app's own listener takes over); a startup failure is logged once and `Cli.run()` resolves `false`; `config/mongo` `options` + `cliOptions`. No startup hook (not needed).                                                                                                                                                                                                                                                                                                                                                              |
| [release-5.7.1](done/release-5.7.1.md)                                       | Release      | Published to npm and GitHub 2026-11-29: version 5.7.1 (no password hash at server start, `File` as the framework's own type, dependencies in range, `oxc-parser` ^0.160.0, Biome 2.6.9). Dropped by user decision: a timing-hash setting, `@types/*` in dependencies, a second yup check. Reviewed by Astra and Sol; all gates pass.                                                                                                                                                                                                                                                                                                                                                       |
| [release-5.7.0](done/release-5.7.0.md)                                       | Release      | Published to npm and GitHub 2026-11-22: version 5.7.0 (P1q phases 0–2: typed `HttpResponse` returns, one response writer with `transformResponse`, error codes on framework error bodies); seven review rounds; fixes from two app-upgrade reports (cluster worker teardown, octet-stream size limit and write error, multipart file order); `HttpError` subclasses for 422–503 and `passwordPolicyIssues`; dependencies updated in range, `oxc-parser` ^0.159.0; all gates, Bun suite and Bun packed consumer pass.                                                                                                                                                                       |
| [release-5.6.1](done/release-5.6.1.md)                                       | Release      | Published to npm 2026-11-15: version 5.6.1 (5.6 review fixes, consumer report: test-database teardown + peer ranges, `requestParser.mediaTypes`); dependencies updated in range, `oxc-parser` `>=0.156.0 <1`, `i18next` `^26.0.1 \|\| ^27.0.0` with the i18next 27 `TranslationFunction` split, Biome 2.6.7 Markdown reformat; `ValidationError` checks under `skipLibCheck: false` (ported from the 5.7 branch).                                                                                                                                                                                                                                                                          |
| [request-media-types](done/request-media-types.md)                           | 5.6.1        | `http.requestParser.mediaTypes`: config map of media type → `'json' \| 'urlencoded'`; default config maps `application/csp-report`. Config only (an app's own `config/http.ts` must add it); multipart/binary aliases wait for the parser registry.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [validation-errors-registry](done/validation-errors-registry.md)             | 5.7.0        | Shipped in 5.7.0: request-validation 400s ask the error registry first (400 fallback unchanged); `RegistrableError` lets `registerErrorHandler(ValidationError, …)` compile and `ValidationError.d.ts` checks under `skipLibCheck: false` (both shipped early, in 5.6.1).                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [release-5.6.0](done/release-5.6.0.md)                                       | Release      | Published to npm and GitHub 2026-10-27: version 5.6.0 (validators at boot, per-method route matching, post-5.5.1 fixes); all dependencies updated in range, `oxc-parser` ^0.156.0, i18next 26.5 `TranslationFunction` fix, Markdown reformat for Biome 2.6 in its own commit; all gates, Bun suite and Bun packed consumer pass.                                                                                                                                                                                                                                                                                                                                                           |
| [release-5.5.1](done/release-5.5.1.md)                                       | Release      | Published to npm 2026-10-06, GitHub release 2026-10-18: version 5.5.1, dated notes, README upgrade notes; optional `oxc-parser` peer ^0.153.0; all gates, Bun suite and Bun packed consumer pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [consumer-review-fixes](done/consumer-review-fixes.md)                       | Post-5.5     | Ships in 5.5.1: `Auth`/`Role` return type restored for subclasses; `generateToken` stale-password race rejects with the wrong-password `BadRequestError`; 5.5.0 notes amended (Health override, `error` field). The validation-registry change moved to queued/ for 5.6.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| [release-5.5.0](done/release-5.5.0.md)                                       | Release      | Published to npm 2026-10-03: version 5.5.0, dated release notes, README upgrade notes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [middleware-errors-registry](done/middleware-errors-registry.md)             | v5.5         | Implemented 2026-10-03: the final sink resolves middleware errors through the registry; `Auth`/`Role`/`RateLimiter` throw coded `HttpError`s (same bodies plus `error` codes, `Retry-After` via the new `headers`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [release-5.4.2](done/release-5.4.2.md)                                       | Release      | Published to npm 2026-10-01, GitHub release 2026-10-03: version 5.4.2, release notes, docs version wording; all gates, Bun suite and packed consumers pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| [vitest-to-node-test](done/vitest-to-node-test.md)                           | Side         | Shipped in 5.3.0: the framework's own suite runs on `node:test`; vitest stays only for the published `setupVitest` helper.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [release-5.4.1](done/release-5.4.1.md)                                       | Release      | Published to npm and GitHub on 2026-09-11. All five local gates pass, plus 813 Bun tests and packed MongoDB smoke; 838 Node tests pass with isolated Redis. Documentation site deployment is separate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [i18n-default-values](done/i18n-default-values.md)                           | P1y-bridge   | Shipped in 5.4.0: English defaults and optional translation peers. Declaration checking without those peers is fixed in 5.4.1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [email-templates-v2](done/email-templates-v2.md)                             | Cross-repo   | Shipped in 5.4.0: typed default email template modules, translatable English verification mail, and module peer ^2.1.0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [bun-runtime-support](done/bun-runtime-support.md)                           | Runtime      | Shipped in 5.4.0: Bun >=1.4.0 support through the Express adapter, runtime tests and packed MongoDB consumers. Floor/latest certification continues in CI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [optional-i18n-declarations](done/optional-i18n-declarations.md)             | Patch        | Core declarations compile with both i18n peers absent and `skipLibCheck: false`; packed regression, 838 tests and all five gates pass. Supersedes P1y-bridge's workaround; vendor-specific typing stays opt-in. I18n docs and generated LLM context updated; docs build passed.                                                                                                                                                                                                                                                                                                                                                                                                            |
| [type-guidance-docs-follow-up](done/type-guidance-docs-follow-up.md)         | Docs / types | Model parity, validation composition and TypeScript 7 checking guidance updated; release notices advance to 5.4.1 in release preparation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [model-boundary-prototype](done/model-boundary-prototype.md)                 | Types        | One-model proof: independent generated contracts remove Mongoose from application checking; same-program wrappers do not reduce cost. Adapter compilation still required. Prototype only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [model-type-cost-experiments](done/model-type-cost-experiments.md)           | Types        | Cold cost mostly predates recent fixes; tested representations offered little benefit. One checker plus incremental caching reused an unchanged check with zero new instantiations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [compiler-type-cost-investigation](done/compiler-type-cost-investigation.md) | Types        | Profiled structural model-type comparison costs; one checker reduced reported memory by about 62% and generic instantiations by 68% in a private snapshot. Analysis only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [consumer-type-parity-validation](done/consumer-type-parity-validation.md)   | Consumer     | Local packed build verified: generation, types and lint pass; 229/230 runtime tests pass, with the single search failure passing focused old/new reruns.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| [params-validation](done/params-validation.md)                               | P1b+         | **Implemented 2026-08-07, unreleased.** Route `params:` schema (validate + coerce path params → `req.appInfo.params`, malformed → 400). Grew beyond plan: also a standalone-`CastError` 400 floor and OpenAPI path-parameter typing.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [codegen-literal-prelude](done/codegen-literal-prelude.md)                   | P1w          | **Shipped in 5.2.1.** Initialized `const` config reads may precede a literal route return.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [type-runtime-parity](done/type-runtime-parity.md)                           | Audit        | **Prepared for 5.4.1 (implemented 2026-09-09).** Model IDs, wrapped overrides, schema options, virtual setters, and validated request types now match runtime. All 817 tests and five required gates pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [model-typing-seam-fixes](done/model-typing-seam-fixes.md)                   | Side         | **Prepared for 5.4.1 (implemented 2026-09-01).** Four type-level fixes from the Mongoose 9.9.4 model-typing audit: no forced `id` virtual (`id: false` / an `id` path now honoured), the sibling `_id: false` spelling honoured on hydrated single-nested subdocuments, every virtual shape typed (populate virtuals → `unknown`, never `never`), and `AppModel` a single queryable type (finders compile; `create({ literal })` and legacy-model assignability caveats disclosed). Each pinned by a fixture in the compile gate; array-sibling `_id: false` and set-only virtual follow-ups resolved by the type/runtime parity fixes; custom `id` virtual limitation remains documented. |
| [v5.2.1-adoption-fixes](done/v5.2.1-adoption-fixes.md)                       | P1x          | **Shipped in 5.2.1.** Grouped same-name controller override identity; `defineSchema` explicit JSON Schema; Pagination emits `page`/`limit`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| [openapi-schema-resilience](done/openapi-schema-resilience.md)               | P2a-fix      | **Shipped in 5.2.0.** Zod input-shape/date export plus per-schema failure containment; one unrepresentable route no longer aborts the document.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| [controller-route-groups](done/controller-route-groups.md)                   | P1u          | **Shipped in 5.2.0.** Parenthesized controller folders organize source without contributing URL segments; runtime and AST codegen share path derivation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| [node-test-readiness](done/node-test-readiness.md)                           | P1v          | **Shipped in 5.2.0.** Public idempotent server-readiness helper prevents sibling root hooks from racing node:test bootstrap; regression and migration warnings included.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| [public-cluster-runner](done/public-cluster-runner.md)                       | P1r          | **Shipped in 5.1.4.** Narrow public `runCluster` with fixed crash-loop safety, structured lifecycle events, signal forwarding, and shutdown timeout; framework/example entries and docs migrated; packed smoke green.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| [named-rate-limit-policies](done/named-rate-limit-policies.md)               | P1t          | **Included in 5.1.4.** Typed merged-config recipe using `policy.someName` directly; canonical docs and example updated; no framework runtime change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [baseline](done/baseline.md)                                                 | P−1          | Perf pin 2026-05-03: plaintext 16591 req/s, realistic 15549 req/s.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| [type-contracts](done/type-contracts.md)                                     | P0           | `BaseRequestContext`, `ProvidesOf`, `UnionAppInfoProvides`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| [runtime-validators](done/runtime-validators.md)                             | P1a          | Standard Schema dispatch, `ValidatorDriver`, `ValidationError`, auto-i18n. 132/132 tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [codegen-mvp](done/codegen-mvp.md)                                           | P1a          | Per-handler `<Method>Request` aliases via runtime introspection. 137/137 tests. Replaced by P1b codegen rewrite.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [tree-router](done/tree-router.md)                                           | P1b          | Tree-based `RouteRegistry`, `ExpressAdapter`, `ControllerManager`. +28% plaintext / +10% realistic. 211/211 tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| [controller-migration](done/controller-migration.md)                         | P1d          | Home + SomeController translated through the registry.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [boot-route-tree-log](done/boot-route-tree-log.md)                           | P1e          | Boot-time project-wide route tree log from `RouteRegistry` (`formatTree.ts`, verbose level).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| [yup-optional](done/yup-optional.md)                                         | P1k          | yup un-bundled: `defineSchema` + `File` export (optional peer); `YupFile` deprecated; content-type-keyed request schemas. beta.51.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| [mongoose-validation-safety-net](done/mongoose-validation-safety-net.md)     | P1o          | **Escaped Mongoose `ValidationError` → 400** when ALL failing model paths match `req.appInfo.request`/`query` keys (first segment, minus `contentType`); any renamed/internal path → 500 stays (never leak model paths); warn/error log split. Shipped 2026-07-05 (905b217), v5.1 behavior change. Superseded plumbing-wise by P1p (net now a registry built-in; semantics unchanged).                                                                                                                                                                                                                                                                                                     |
| [error-handler-registry](done/error-handler-registry.md)                     | P1p          | **Typed HTTP errors + extensible error→response registry.** `HttpError` + 5 subclasses (`services/http/httpErrors.ts`); `httpServer.registerErrorHandler(ErrorClass, fn, {logLevel?})` → unregister fn; consumer tier before built-ins (HttpError mapper verbose + P1o net warn), first non-null wins, handler-throw aborts → 500. Catch block = headersSent → registry walk → 500. Implemented 2026-07-05 ([impl plan](done/error-handler-registry-implementation.md)); docs chapter 06-Controllers/04-error-handling written (docs repo, uncommitted). Additive, v5.1.                                                                                                                   |
| [config-schema-codegen](done/config-schema-codegen.md)                       | P1l          | `getConfig()` emits inline value-**shape** types (no literals, no secrets, no `import()`; arrays stay tuples). beta.54.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [codegen-ast](done/codegen-ast.md)                                           | P1n          | oxc AST codegen front-end — replaced ghost + regex (`importResolution.ts` + `ghostController.ts` **deleted**). Shipped v5.0.0; boot fallback removed → declarative controllers required.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| [codegen-zero-init](done/codegen-zero-init.md)                               | P1j          | Zero-init `npm run gen` (no controller/middleware/model `new`). Delivered via the AST front-end (P1n); Phases 0–3 ✅, Phase 4 moot. **Phase 5 (drop `skipWrap` + `process.exit(0)`) → v6** under [static-middleware-cutover](later/static-middleware-cutover.md).                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [openapi-generator](done/openapi-generator.md)                               | P2a          | OpenAPI 3.1 generator (`npm run openapi`) + vendor-neutral `toJsonSchema` driver seam (zod native, yup `describe()`, graceful placeholder). Runtime walk of `RouteRegistry.flatten()`. Unblocks MCP (P2d). 2026-06-20.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [test-helpers](done/test-helpers.md)                                         | P1i          | Runner-agnostic test setup (`setupFramework`); `setupVitest`/`globalSetupVitest` thin wrappers + new `setupNodeTest` → consumers can use `node:test`. vitest optional peer. Folded-in `createTestApp` utils NOT built. 2026-06-21.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| [cache-drivers](done/cache-drivers.md)                                       | P1c          | **Make redis optional (cache half).** `CacheDriver` interface + memory-default driver + lazy redis driver; `config/cache.ts`; zero-TTL skip (#10, #13). Default cache backend is now in-memory. 2026-06-22.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| [rate-limiter-lazy](done/rate-limiter-lazy.md)                               | P1b+         | **Make redis optional (rate-limiter half).** RateLimiter redis driver lazy-`import()`s `@redis/client` (deferred `whenReady`, non-blocking sync client); memory/mongo never touch it. `@redis/client` flipped to an optional peer with cache-drivers. 2026-06-22.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [docs-sweep](done/docs-sweep.md)                                             | P1g          | Audit the documentation repository against v5 behavior. Pass 1 ✅ (2026-06-06) + Pass 2 re-sweep ✅ (2026-06-22, 18 chapters, 5 audit agents). Build green (`onBrokenLinks: throw`). Unblocks llm-skills.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## v5.1 extras (no phase doc — tracked as bullets)

- `bodyParsing: 'parsed' | 'raw' | 'none'` modes + parser registry (`app.parsers`); seed its built-ins from `requestParser.mediaTypes` ([request-media-types](done/request-media-types.md), 5.6.1)
- `File` type export — ✅ shipped (beta.51)
- **Route-level multipart single-element extraction** — let a route declare which multipart fields are scalar; the router unwraps their single-element arrays **before** validation, so the schema stays the clean logical shape (`avatar: z.instanceof(File)`) and codegen reads that output type directly. Chosen over a schema-side `multipartScalar` helper (that wrapper was prototyped and dropped — it pushed a parser concern into the schema/types). Interim: validator-native `.array().length(1).transform(...)`. Revisits the parser-side `getFieldShape` idea from `decisions.md` → "Multipart parser is always-array" as an opt-in route convenience. Not scheduled.
- ✅ **Project boot hook (`bootHttp`)** — shipped 2026-06-22. **Explicit** `Server` constructor option `bootHttp(app)` (type `BootHttpHook`), called in `startServer` after controllers register, before the adapter mounts (type + call inlined in `server.ts` — no separate module). Explicit, NOT file-discovered — every framework folder is owned (config/ merges its files, controllers/ auto-loads its files), so there's no conflict-free folder to scan. HTTP-specific (needs `app.httpServer`). For ad-hoc routes (`registerRoute`) + Express middleware + boot setup. **`useGlobal`/global-middleware positioning still deferred** — lands in this same hook later (see [tree-router](done/tree-router.md) note).
- ✅ **`routes` CLI command** — shipped 2026-06-22. `node src/cli.ts routes` / `npm run routes` prints the route tree via `formatRouteTree` over a `skipWrap` registry build (the `openapi` command's pattern). `formatTree.ts` got its first unit test (0→96%).

## v5.1.4 — released 2026-07-19

- ✅ [Public cluster runner](done/public-cluster-runner.md) — additive Node-only export with fixed
  safety policy, lifecycle events, signal forwarding, and bounded shutdown.
- ✅ [Typed rate-limit policy recipe](done/named-rate-limit-policies.md) — documentation/example
  only; no framework runtime change.
- ✅ Documentation corrections: default controller paths come from folder prefix + lowercased class
  name (not filename), and ordinary API tests assert raw application i18n keys unless application
  locales are explicitly loaded.

## v5.2.0 — released 2026-07-20

- ✅ [OpenAPI schema resilience](done/openapi-schema-resilience.md) — request-input Zod export,
  coerced date-time convention, and per-schema containment.
- ✅ [Route-transparent controller groups](done/controller-route-groups.md) — parenthesized folders
  organize source without changing URLs or generated-type placement.
- ✅ [Deterministic node:test readiness](done/node-test-readiness.md) — application root hooks and
  the framework preload await one server-start promise; testing migration traps are documented.

## v5.2.1 — released 2026-07-20

- ✅ [Literal route-getter setup](done/codegen-literal-prelude.md) — initialized `const` config reads
  may precede a literal return, keeping route-local typed policy tuples codegen-safe.
- ✅ [5.2.1 adoption fixes](done/v5.2.1-adoption-fixes.md) — Pagination contributes its optional
  `page`/`limit` parameters to OpenAPI, and a grouped same-name controller remains an override.

## 5.2.2 — released 2026-08-01

- Model-typing regression coverage for complex schema/document patterns.
- `defineSchema(validate, { jsonSchema })` — dependency-free explicit OpenAPI shape.

## 5.3.0 — released 2026-08-08 (patches 5.3.1–5.3.3 followed)

Version settled 2026-08-08: it carries a behavior change (`CastError` 500 → 400), a new feature
(`params:`), and a consumer-action item (`oxc-parser`), so a minor is correct.

- ✅ Framework test suite migrated to `node:test`.
- ✅ [Route `params:` schema](done/params-validation.md) — plus the standalone-`CastError` 400 floor
  (**behavior change**: client-caused cast failures are now 400, not 500) and OpenAPI path-parameter
  typing.
- ✅ `oxc-parser` demoted to an **optional peer** — native codegen-only binary out of production
  installs (27 MB → 24 MB). **Consumer action required**: `npm i -D oxc-parser` to run codegen.
- ✅ Benchmark fixture repaired — it had not booted since `#assertBootConfig` landed, so nothing was
  pinned between 2026-05-10 and 2026-08-08. New reference: plaintext 22,144 req/s · realistic
  18,329 req/s (median of 8, Node 26.5.1). **This is the pre-P1q reference point.**
- ✅ Dead `benchmark2` script removed (targeted `https://` + HTTP/2; the framework serves neither, so
  it reported `0.00 req/s` / 10000 errored).

## 5.4.0 — released 2026-09-01

- ✅ [i18n default values](done/i18n-default-values.md) (P1y-bridge) — every framework message is a key with an in-code English default (`t(key, { defaultValue })`): middleware, Auth controller + validation, email, 404/500 sinks. **Behavior change**: a missing framework key answers English instead of leaking the raw key. `i18next` + `i18next-fs-backend` → **optional peers** (install only if you translate). The original declaration-check workaround is superseded by [optional i18n declarations](done/optional-i18n-declarations.md).
- ✅ [Email templates v2](done/email-templates-v2.md) — shipped pug replaced by typed TS template modules compiled into dist; module peer → `^2.1.0` (its built-in js/ts engines render them out of the box); verification mails were hardcoded Russian → English + translatable; nullable-email guard on all User/UserOld mail methods; html `lang` follows request locale.
- ✅ `configureTestServer` — test bootstrap accepts project `Server` options so `bootHttp` runs under test (+ boot-ordering fix).
- ✅ Typing fix: phantom `_id` dropped from plain nested paths on hydrated documents.
- ✅ Dead locale keys trimmed (`auth.userProvided/errorUExist/errorUAlready/noAccessRights`, `email.newPassword`).
- ✅ [Bun runtime support](done/bun-runtime-support.md) — Node-compatible Express runtime and packed MongoDB consumer certified for the release.
- ✅ P1y Phase 0 slice: `email.greeating` → `email.greeting` rename with old-key alias (folded into 5.4 by user decision 2026-08-31; see [i18n-contracts-and-tooling](queued/i18n-contracts-and-tooling.md)).

## 5.4.1 — released 2026-09-11

User-selected patch release of the current post-5.4.0 fixes. See
[release preparation](done/release-5.4.1.md) and `CHANGELOG.md` for verification
and compatibility notes. Includes optional-i18n declarations, model/validation
parity, security/cache fixes and the optional oxc-parser ^0.149.0 peer update.
Published to npm and [GitHub Releases](https://github.com/adaptivestone/framework/releases/tag/5.4.1).
Documentation site deployment remains separate.

## 5.4.2 — released 2026-10-01 (npm; GitHub release 2026-10-03)

User-selected patch release. See [release preparation](done/release-5.4.2.md) and
`CHANGELOG.md`. Race-safe session issuance (password reset, concurrent
login/logout), i18n detector crash and fall-through, listen after mount,
long-TTL memory cache, streamed 413, pagination overflow, CORS `Vary`,
`createuser --token`; optional peers accept Sentry 11 and vitest 5, and codegen
requires oxc-parser ^0.152.0. Email case-folding stays queued
([email-normalization](queued/email-normalization.md)).

## 5.7.6 — prepared 2026-12-21

See [release preparation](done/release-5.7.6.md) for the migration CLI flag,
renewable locks and automatic index error reporting from PR #98.

## 5.7.5 — released 2026-12-20

See [release preparation](done/release-5.7.5.md) and the upgrade notes in
`README.md` for credential changes, token indexes, role configuration,
logging and request size limits. The [dependency refresh](done/dependencies-5.7.5.md)
was published with tag `5.7.5` on 2026-12-20.

## 5.7.4 — released 2026-12-06

Patch requested for an app that runs `runCluster` under pm2 in fork mode. See [release preparation](done/release-5.7.4.md) and `CHANGELOG.md`: the primary closes its own IPC channel on the turn after its workers are gone, as the worker path in `server.ts` already did, so a process manager's `message` listener no longer keeps it alive until it is killed.

## 5.7.3 — released 2026-12-06 (npm + GitHub release)

User-requested patch release from an app's zod migration and CLI report. See [release preparation](done/release-5.7.3.md) and `CHANGELOG.md`: zod validation messages get their i18n values (`params` with yup's names), the yup OpenAPI export keeps bounds, formats and patterns, the CLI handles SIGTERM/SIGINT from the moment the `Cli` is constructed, and a middleware that rejects without a reason stops the request instead of continuing to the handler (found while planning 5.8).

## 5.7.2 — released 2026-11-29 (npm + GitHub release)

User-requested patch release from an app's CLI requests. See [release preparation](done/release-5.7.2.md) and `CHANGELOG.md`: the standalone CLI stops on SIGTERM/SIGINT (a command opts into a grace period with `stopGracePeriodMs` and `this.signal`), a CLI startup failure is reported once, `config/mongo` passes driver options (`options`, `cliOptions`), and yup request keys named like `Object.prototype` members no longer answer 500. [GitHub release](https://github.com/adaptivestone/framework/releases/tag/5.7.2).

## 5.7.1 — released 2026-11-29 (npm + GitHub release)

User-requested patch release. See [release preparation](done/release-5.7.1.md) and `CHANGELOG.md`: the HTTP server no longer computes a password hash at start (the first unknown-account login does, at the same cost), `File` is the framework's own type so apps need no parser types, and dependencies are updated in range. [GitHub release](https://github.com/adaptivestone/framework/releases/tag/5.7.1).

## 5.7.0 — released 2026-11-22 (npm + GitHub release)

The 2026-11-17 follow-up review fixes Node stream cancellation and copied-request
overrides of built-in controllers; see the release card for regression coverage.

User-selected minor release. See [release preparation](done/release-5.7.0.md) and `CHANGELOG.md`: handlers return typed `HttpResponse` values, every framework response goes through one writer with a `transformResponse` hook, error handlers can return responses, and framework error bodies carry stable `error` codes (P1q phases 0–2). The middleware rework (P1m) and its design documents are not part of it; OpenAPI response contracts follow as 5.8. [GitHub release](https://github.com/adaptivestone/framework/releases/tag/5.7.0).

## 5.6.1 — released 2026-11-15 (npm + GitHub release)

User-selected patch release. See [release preparation](done/release-5.6.1.md) and `CHANGELOG.md`: the 5.6.0 review fixes, test-database teardown, `requestParser.mediaTypes`, wider `oxc-parser` and `i18next` peer ranges, and the `ValidationError` declaration fix under `skipLibCheck: false`. [GitHub release](https://github.com/adaptivestone/framework/releases/tag/5.6.1).

## 5.6.0 — released 2026-10-27 (npm + GitHub release)

User-selected minor release. See [release preparation](done/release-5.6.0.md) and `CHANGELOG.md`: route validators are built at boot (a schema no driver matches fails `startServer()`), a static route no longer hides a `:param` route that has the method, recovery/verification persist in one write, plus the post-5.5.1 fixes. Codegen requires `oxc-parser` ^0.156.0. The work labelled v5.6 below moves to the next minor. [GitHub release](https://github.com/adaptivestone/framework/releases/tag/5.6.0).

## 5.5.1 — released 2026-10-06 (npm; GitHub release 2026-10-18)

User-selected patch release. See [release preparation](done/release-5.5.1.md) and `CHANGELOG.md`: `Auth`/`Role` subclasses may return a response again, and a login racing a password change answers the wrong-password 400 from `generateToken` itself. The validation-registry change waits for 5.6 ([validation-errors-registry](done/validation-errors-registry.md)). [GitHub release](https://github.com/adaptivestone/framework/releases/tag/5.5.1).

## 5.5.0 — released 2026-10-03 (npm)

User-scoped minor release. See [release preparation](done/release-5.5.0.md) and `CHANGELOG.md`.

- ✅ [Keyed hashing for short secrets](done/short-secret-hashing.md) — `hashSecret` / `verifySecret` in `helpers/crypto.ts`: per-purpose HMAC-SHA256 keyed from `AUTH_SALT` via HKDF, for e-mail/SMS login and reset codes. Additive; implemented 2026-10-01, not yet released.
- ✅ [Canonical rate-limit request keys](done/rate-limit-request-keys.md) — `consumeKeyComponents.request` values are NFKC + trim + lowercase, field-named and hashed, so spelling variants share one budget and e-mails leave keys/logs; `gerenateConsumeKey` → `generateConsumeKey` (old name deprecated until v6). Behavior change: request-keyed counters reset once. Implemented 2026-10-02.
- ✅ CORS `exposedHeaders` — `Cors` param + `http.corsExposedHeaders` (default `['Retry-After']`) send `Access-Control-Expose-Headers` on actual responses to allowed origins (no phase doc; 2026-10-02).
- ✅ [Coded, translatable `HttpError` + one error contract](done/coded-http-errors.md) — every framework error answers `{ error?, message, errors? }`: details form `{ message, code?, i18nKey?, errors? }` (app-named `i18nKey`, server-only; field errors rendered and translated like request validation); validation and safety-net 400s gain `message`, safety-net values become arrays; explicit custom `{ message, body }` mode (exclusive with the contract fields); positional `body` deprecated → v6. Audit follow-ups listed in the plan. Implemented 2026-10-02.
- ✅ [Built-in health endpoints](done/health-endpoints.md) — `Health` controller: `GET /health/live` (process only) and `GET /health/ready` (Mongo ping, 503 on failure); optional `HEALTH_TOKEN` (header or `?token=`, 401); successful probes not request-logged. First slice of P2b. Implemented 2026-10-02.
- ✅ [Config types keep spread env keys](done/config-override-env-types.md) — codegen also reads the framework config an app config overrides, filling ONLY keys that are `undefined` at gen time (`...originalAuth` → `saltSecret: string | undefined` in every environment); valued keys keep their type. Implemented 2026-10-02.
- ✅ [OpenAPI required vs optional auth](done/openapi-optional-auth.md) — `requiresAuth` on `Auth`/`Role` (and app middleware) makes a route's security required; a token reader alone (`GetUserByToken`) documents it as optional `[{}, …]`. Implemented 2026-10-02.
- ✅ [Log redaction on Winston](done/log-redaction.md) — P1z rule 5 shipped early: `config/log.ts` `redact` (default authorization/cookie/password/secret/token) replaces matching field values before every transport; same key carries to v6. Implemented 2026-10-02.
- ✅ [`createEnv` CLI command](done/create-env-command.md) — creates `.env` from `.env.example` with a fresh `AUTH_SALT`; no-op when `.env` exists. Implemented 2026-10-02.
- ✅ Error-contract follow-ups ([coded-http-errors](done/coded-http-errors.md) audit) — 404/405/415/malformed-URL/500 texts translatable (`http.*` keys), one 500 text, Auth controller on `translateWithDefault`, unverified login answers `error: 'EMAIL_NOT_VERIFIED'` (`notVerified` deprecated). Implemented 2026-10-03.
- ✅ [Middleware errors through the registry](done/middleware-errors-registry.md) — the final sink resolves middleware errors through the registry; `Auth`/`Role`/`RateLimiter` throw coded errors (`AUTH001`, `NO_ACCESS`, `TOO_MANY_REQUESTS`); `headers` on `HttpError` and handler results carries `Retry-After`. Implemented 2026-10-03.

## After 5.7.0 — P1q line and P1m

Moved out of 5.5 on 2026-10-03 so the finished 5.5 batch is not held back by the response bridge; 5.6.0 then shipped without it. 5.7.0 ships P1q phases 0–2.

- [Async middleware v2 opt-in](queued/async-middleware.md) (P1m) — co-designed with P1q: `static contractVersion = 2`, returned `HttpResponse` through P1q's writer, throws through the error registry; v1 default untouched until v6. Not in 5.7.0: the built rework breaks 5.6 apps in several places, so it waits for a compatibility decision (shims or v6). Its design documents from the 2026-10-31 to 2026-11-01 round are kept on the `plans/middleware-design` branch and return with its release.

- [Universal typed HTTP responses](active/universal-http-responses.md) — additive returned-response algebra + Express writer; JSON/text/empty/redirect/stream/file/native Web response; throwable errors preserved; legacy `res` coexists. Phases 0–2 ✅ shipped in 5.7.0 (`Auth` included); Phase 3 next, as 5.8.
- **Design the P1s metrics hook point during P1q**, even if the metrics driver ships later — the
  ResponseWriter is the instrumentation seam, and adding it afterwards means reopening the hot path.
  As of Phase 2 every framework-rendered response passes `ExpressResponseWriter.write()`.
- Resolve `bodyParsing` — `'raw'`/`'none'` are accepted by the type and do nothing (the JSDoc says
  so, without a version promise since 2026-10-03). Implement (the request-side half of P1q's thesis) or
  remove them from the type.
- ✅ `RequestParser` 413/400 → `HttpError`s through the registry (the optional follow-up of
  [middleware-errors-registry](done/middleware-errors-registry.md)), done with P1q Phase 2 on
  2026-10-31; the bodies gained the `PAYLOAD_TOO_LARGE` / `MALFORMED_BODY` codes with the 5.7.0 error codes.

The former "small independent items" were already done when checked on 2026-10-03: Redis-dependent
tests skip when Redis is unreachable (`src/tests/redisAvailability.ts`), `OpenApiGenerator.ts` has no
NUL byte, and the deploy docs carry the "HTTP/1.1 only — terminate TLS and HTTP/2 at your proxy" note.

## 5.8 target

- [OpenAPI response contracts](queued/openapi-responses.md) — typed handler outcomes plus structural validation/middleware/error responses and optional authoritative Standard-Schema body contracts.
  **Deliberately split from the P1q release**: it documents the descriptors P1q invents, and stabilizing a new
  authoring surface _and_ a contract derived from it in one release is too much at once.
  **Decided 2026-11-16 (user):** it is the next release after 5.7.0, built from main. It needs only P1q phases 0–2, not the middleware rework.
- Candidates from [app-upgrade-findings](queued/app-upgrade-findings.md): per-request rate limits, the duplicate-key 409 (needs a decision on default vs flag), Health `checks()` with instance info, and the small additive error items (more `HttpError` subclasses and `passwordPolicyIssues` already shipped in 5.7.0).

## Unscheduled

- A native `BunAdapter` remains separate/unscheduled; Bun through the Express
  adapter already shipped in 5.4.0.
- [Observability Phase 1 — metrics](queued/metrics-seam.md) stays queued until it is planned with the broader observability work. Its automatic HTTP response status/size measurements may build on P1q's response writer.
- [Vendor-neutral logging + Pino](queued/logging-facade-and-pino.md) starts with an additive v5.x
  contract/conformance phase; the public logger, config and dependency replacement land together
  in v6 because `IApp.logger` currently exposes Winston directly.

## v6 breaking defaults (no phase doc — tracked as bullets)

- Ordinary controllers and registry middleware no longer receive `res`; they return `HttpResponse | void`. Native Web response pass-through and explicitly adapter-specific raw routes remain. See [P1q](active/universal-http-responses.md).
- Strict Content-Type by default
- Case-sensitive + strict trailing-slash by default
- `YupFile.check` single-file semantics
- Remove the positional `body` argument of `HttpError` and its subclasses (deprecated in 5.5.0 for `{ message, errors }` / `{ message, body }`; see [coded-http-errors](done/coded-http-errors.md))
- Remove `notVerified: true` from the unverified-login 400 (deprecated in 5.5.0; `error: 'EMAIL_NOT_VERIFIED'` replaces it).
- Remove the transitional built-in response bridge (`services/http/builtInResponse.ts`, the adapter's `claimBuiltInResponse` branch and the `ASF_DEP_DROPPED_RESPONSE` warning, added in 5.7.0): an override must return the built-in handler's response. See [P1q](active/universal-http-responses.md).

(Async/await middleware contract — formerly a bullet here — now has its own card: [async-middleware](queued/async-middleware.md), P1m: v5.6 opt-in via `contractVersion = 2`, v6 flip.)

## Conventions

- **Each phase doc fits on one screen** when collapsed. Goal, files, API, test plan, out-of-scope, done.
- **Add one Mermaid visual overview when relationships matter** — three or more dependent phases, branches, owners, or downstream consumers. Keep prose authoritative; the diagram is navigation, not a second specification.
- **Out-of-scope lists are mandatory.** "What's NOT in this phase" prevents scope-creep panic.
- **Files touched is exhaustive.** If a phase modifies a file not listed, that's a bug in the plan.
- **Done when is verifiable in under 5 minutes.** Not "feature complete"; specific commands or observations.

## Reference

- [Prior art](./reference/prior-art.md) — Hono internals, TanStack Router codegen, Standard Schema, Encore.ts, OTel HTTP semconv
- [Decisions](./reference/decisions.md) — settled architectural choices
- [Open questions](./reference/open-questions.md) — unresolved trade-offs
- [Glossary](./reference/glossary.md) — `RouteNode`, `HandlerEntry`, `MiddlewareEntry`, `RouteRegistry`, etc.

## Archive

- [`_archive/REFACTOR_PLAN_v1.md`](./_archive/REFACTOR_PLAN_v1.md) — the original synthesis doc
