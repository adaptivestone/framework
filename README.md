# @adaptivestone/framework

A TypeScript-first, ESM Node.js framework: convention-based controllers and
Mongoose models, a tree-based router with per-controller generated route/handler
types, and batteries-included auth, rate limiting, i18n, and caching.

📖 **Full documentation → https://framework.adaptivestone.com/**

🤖 **LLM-ready docs (whole site as one file) → https://framework.adaptivestone.com/llm-context.md**

## Requirements

- **Node ≥ 24** (ESM-only, runs `.ts` sources natively) — or **Bun ≥ 1.4.0**, see [Runtimes](#runtimes)
- **MongoDB** — required; boot fails fast without `MONGO_DSN`
- **`AUTH_SALT`** — required; generate one with `node src/cli.ts generateRandomBytes`

## Runtimes

Node is the primary runtime. **Bun ≥ 1.4.0** is supported as an additional one:
the same application code, the same Express adapter, running on Bun's Node
compatibility layer — there is no Bun-specific build, no `Bun.serve` path, and
no dependency pin or override needed. 1.4.0 is the floor because it is the first
stable Bun that imports the Mongoose/BSON graph the framework resolves.

Certified on every release, on both the floor and the latest stable Bun: the
framework test suite; and a consumer that installs the published tarball with
`bun install`, imports the public entry points, boots a `Server`, serves a
request, runs Mongoose create/read/update/delete against MongoDB and shuts down.

Node-only, as of Bun 1.4:

- **`cluster.js` / `runCluster`** — the multi-process production entry point. It
  imports fine under Bun, but only the Node path is tested; run single-process
  under Bun (or put the process manager outside the app).
- **Node's test-runner CLI.** Bun implements the `node:test` _API_ but not
  `node --test`, so a Bun project runs its suite with `bun test` and the
  framework preloads rather than the flags the Node docs show. Five framework
  test files need `mock.module()` (Node's `--experimental-test-module-mocks`),
  which Bun does not implement ([oven-sh/bun#5090][bun-5090]), and are the only
  thing excluded from the Bun run: `cluster.test.ts`, `models/UserOld.test.ts`,
  `helpers/redis/redisConnection.failure.test.ts`,
  `services/http/middleware/RateLimiter.redisSetup.test.ts`,
  `services/i18n/I18n.missing.test.ts`. Everything else passes on both runtimes.
- **`assert.deepStrictEqual` against a Mongoose array.** Bun 1.4 reports any
  `Proxy` — which is what a Mongoose array is — as unequal. Spread it first
  (`[...doc.tags]`). This is a test-assertion quirk; the values themselves are
  correct.

[bun-5090]: https://github.com/oven-sh/bun/issues/5090

## Quickstart

The fastest way to start is to clone the example project and use it as a
template — it ships a working `Server`, controllers, config, tests, and a Docker
dev stack (MongoDB + Redis included):

```sh
git clone https://github.com/adaptivestone/framework-example-project.git my-app
cd my-app
docker compose up
```

Your app starts at `http://localhost:3300`. Provide an `AUTH_SALT` before first
boot (see Requirements and `.env.example`). Edit a controller under
`src/controllers/` and the dev server reloads automatically. Full walkthrough in
the [Getting Started guide](https://framework.adaptivestone.com/).

To add the framework to an existing project instead:

```sh
npm install @adaptivestone/framework
```

## Upgrade notes (5.7.6)

For deployments that must finish migrations before starting the new release, run

```sh
node src/cli.ts migration/migrate --fail-on-lock
```

With this flag, a busy lock exits 1 even when warnings are muted. Without it,
a second replica still skips the run and exits 0. Both modes exit 0 after a
successful run or when nothing is pending. A failed migration or lost lock exits 1.

Let older migration runners finish before upgrading. The runner renews its
ten-minute lock during long migrations. If it loses ownership during `up()`,
that call can still change data. The runner stops before recording the result
or starting another migration once it detects the loss. Keep `up()` idempotent
so a retry can safely repeat unfinished work.

## Upgrade notes (5.7.5)

- Saving an existing `User` with a new email address clears verification,
  signed-in sessions and pending email links. A password change ends prior
  sessions and cancels outstanding recovery links. This includes changes
  through `createuser --update`. Allow users to verify their new address.
  Use document `save()` for credential changes. Mongoose query updates
  such as `updateOne()` skip the password hashing and revocation hooks.
- New password reset links expire after 30 minutes. To change this, set
  `auth.passwordRecoveryTtlMinutes` to a positive integer. Existing links
  retain their stored expiration. The verification link lifetime is unchanged.
- The default JSON representation of a hydrated `User` omits password and
  token fields. Use an explicit list of fields when returning user data,
  especially with `lean()`, `toObject()` or a custom JSON transform.
  A failing `transformResponse` sends the original response.
- For large collections, plan the build of two ordinary indexes on
  `verificationTokens.token` and `passwordRecoveryTokens.token`. If automatic
  index creation is off, add them through your regular migration process.
- Pass an array of non-empty strings to `Role`, for example
  `[Role, { roles: ['editor'] }]`. Check values loaded from the environment
  before registering a route.
- The multipart body limit includes boundaries and part headers. The default
  is 53 MiB, derived from the total file and field byte limits plus 4 KiB per
  allowed part (up to 1 MiB of extra space). Use
  `http.requestParser.maxMultipartBodySize` to set a different byte limit.
  Header names and values are limited to 16 KiB per part by default
  (`http.requestParser.maxMultipartHeaderSize`). Individual file, field and
  count limits still apply.
- Access logs now record the method on arrival and the route template on
  completion. Requests without a matched route are labelled `unmatched`.
  If you replace `config/log.ts`, include the updated default `redact` keys
  in your own list. Keep credentials out of message strings and error text.
- Projects using the optional test database helper can upgrade to
  `mongodb-memory-server` 12. Version 11 remains supported.

### Deployment checks

Set `ipDetector.trustedProxy` to the addresses or CIDRs of the proxies you
control. Use an empty list for direct connections. The default includes
private networks. Restrict access to the app port and have the ingress set
the forwarding chain from trusted connection information.

The default login limit includes IP and route. For a separate account budget,
mount a second limiter on the login route with a distinct `limiterOptions.keyPrefix`
and `consumeKeyComponents` set to
`{ ip: false, route: true, user: false, request: ['email'] }`.
Adding email to the IP key counts each IP and email combination separately.
MongoDB and Redis use per-process memory limits while their stores are
unavailable. A remaining store error allows the request through. Enforce
any required hard cap at the ingress as well.

Limit concurrent uploads and request sizes at the ingress. The 5.x global
parser processes uploads before route middleware runs.

## Upgrade notes (5.7.2)

See the [5.7.2 release notes](CHANGELOG.md). Check these when you upgrade:

- `Cli.run()` no longer rejects when startup fails (config, command loading,
  models, the Mongo connection): it logs the error and resolves `false`. An
  entry point that handled the rejection itself no longer receives it.
- `initAllModels({ waitForConnection: true })` no longer logs a failed
  connection. Code that calls it outside the CLI should log the rejection.
- CLI commands stop on SIGTERM and SIGINT (exit code 143 or 130). Where Node
  runs as PID 1 in a container, a command used to ignore SIGTERM until it was
  killed; now it stops at once. A command that must finish its work sets
  `stopGracePeriodMs` and returns when `this.signal` aborts. Signal handlers
  your app or command installs keep working: the CLI leaves the signal to them.

## Upgrade notes (5.7.1)

See the [5.7.1 release notes](CHANGELOG.md). `File` from `types.js` is now the
framework's own type: `filepath`, `originalFilename` (which can be
`undefined`), `mimetype` and `size`. Code that read other members of the
parser's file object, or called `new File(…)`, no longer compiles. Apps that
added `@types/formidable` only for `File` can remove it.

## Upgrade notes (5.7.0)

See the [5.7.0 release notes](CHANGELOG.md). Handlers that write to `res` keep
working. Check these when you upgrade:

- Validation, routing, body-parsing and server error bodies now carry an
  `error` code (`VALIDATION_FAILED`, `NOT_FOUND`, `SERVER_ERROR` and others,
  exported as `FRAMEWORK_ERROR_CODES`). Statuses and messages are unchanged.
  Tests that compare whole error bodies must add the field. The built-in
  `Auth` and `Health` controllers' own answers are unchanged.
- A catch-all `registerErrorHandler(Error, …)` now also receives
  request-validation errors and the body parser's 413 and 400. Return `null`
  for the errors you do not handle, to keep the default answers.
- A `{ status, body }` result from an error handler must be a valid response.
  A 206, or a status outside 200–599, is logged and answered with the 500. The
  result sets its own `Content-Type`, replacing one set on `res` earlier. A
  result without a body adds no `Content-Type` and no longer answers 304 to
  a conditional request, and a 304 result gets no `ETag`. A `Set-Cookie` in
  its `headers` is added to the cookies already on the response, and `Vary` is
  merged; before, both replaced what was there. A result without a body is
  sent without one, so an Express `json replacer` no longer sees it.
- The built-in `Auth`, `Home` and `Health` handlers return their response. An
  override that calls one should return the result:
  `return super.postLogin(req, res)`. One that calls it without returning still
  answers for now, with a one-time `ASF_DEP_DROPPED_RESPONSE` warning; v6
  removes that. Its response goes out when the override finishes, so code after
  the call runs first, and if that code throws, the client gets the error
  response. `res.statusCode` shows the built-in status after the call, as
  before, but `res.headersSent` is still false, and waiting for `res` to
  finish inside the override never completes.
- An override that calls a built-in handler and then answers through `res`
  itself should do so before it returns; otherwise the built-in response can
  be sent first.
- The built-in handlers no longer call `res.json` or `res.status`. A wrapper
  around `res` that changed what they send no longer has an effect, and a
  status set on `res` before the call is replaced by the built-in status.
  Change the returned response instead. A built-in handler used directly as
  an Express route handler no longer answers by itself.
- An override of `HttpServer.resolveError` should also return the `response`
  to send, and must change `response` itself to change the answer.
- An Express error middleware that your app mounts itself (for example in
  `bootHttp`) now receives the body parser's 413 and 400 before the framework
  answers them.
- An override annotated `Promise<Response>` that returns the built-in result no
  longer compiles. Widen the annotation or drop it.
- Framework-built JSON responses (404, 405, 415, validation and body-parser
  errors, the 500, and the built-in `Auth`, `Home` and `Health` answers) are
  sent as `application/json`, replacing a `Content-Type` set on `res` earlier,
  for example by a middleware. To send another media type on the responses it
  sees, set `contentType` in `transformResponse`.
- The `Auth` answers without a body (register 201, verify and recover 200) no
  longer send `Content-Type: application/json`, and an Express `json replacer`
  no longer sees them.
- A thrown `HttpError` with a 5xx status is logged at `error` (other statuses
  stay at `verbose`), so it now reaches Sentry at the default level.
- Cluster workers (`runCluster`, pm2 cluster mode) finish their `'shutdown'`
  teardown before they exit, as a single process does. A worker that keeps a
  handle open (a timer or a socket that is never closed) now exits with code 1
  after 10 seconds instead of at once with 0, unless the process manager kills
  it first (pm2's `kill_timeout`, or a `shutdownTimeoutMs` below 10 seconds);
  close such handles in a `'shutdown'` listener.
- An `application/octet-stream` body above `http.requestParser.maxFileSize`
  (20 MB by default) is answered with 413; 5.6.1 accepted any size. To accept
  larger bodies, raise `maxFileSize` and `maxTotalFileSize` in your app's
  `config/http.ts`.
- A rate limiter with `ip` disabled warns once when a request without any
  enabled identity shares the route's bucket. If you see it, enable `ip` in
  `consumeKeyComponents`.
- `File` from `types.js` now types an upload (`filepath`, `mimetype`,
  `originalFilename`, `size`). Code that read web `File` members from it, which
  were never there at runtime, no longer compiles.
- Generated `*.routes.gen.ts` files have a new header line. If you commit
  them and run `node src/cli.ts generatetypes --check` in CI, regenerate them
  once after upgrading.

## Upgrade notes (5.6.1)

See the [5.6.1 release notes](CHANGELOG.md). Check these when you upgrade:

- To accept browser CSP violation reports (`application/csp-report`) in an app
  with its own `config/http.ts`, add
  `mediaTypes: { 'application/csp-report': 'json' }` to its `requestParser`.
  Your file replaces the framework's, so the new default does not reach it.
- Child routes now validate middleware schemas inherited from parent
  controllers. Input those schemas reject now receives a validation 400.
- Cache misses return the same serialized value as hits (dates as strings,
  `toJSON()` applied, undefined properties omitted).
- The `User` model declares an index on `sessionTokens.token`. With automatic
  index creation it is built on startup; plan the build for large collections.
- The optional peers accept `oxc-parser` 0.156 or any later 0.x release and
  i18next 26 or 27. Before moving to i18next 27, read its migration guide:
  empty translations now fall back, and `/` is no longer escaped.
- `TranslationFunction` (`req.appInfo.i18n.t`) splits `t(key, options?)` into
  `t(key)` and `t(key, options)`, as i18next 27 does. A call that passes options
  which may be `undefined` no longer compiles; pass them only when defined.
- A failed test database drop now fails the shipped teardown hook instead of
  being ignored.

## Upgrade notes (5.6.0)

See the [5.6.0 release notes](CHANGELOG.md). Check these when you upgrade:

- Register custom validator drivers (`ValidateService.register`) at module
  scope, before `startServer()`. Routes now pick their driver once at boot, so
  a driver registered inside the `bootHttp` hook no longer reaches them, and a
  schema no driver matches fails `startServer()` instead of answering 500.
- A static route answers only for the methods it defines. With
  `GET /events/new` and `DELETE /events/:slug`, `DELETE /events/new` now reaches
  the `:slug` route instead of answering 405.
- A per-mount `RateLimiter` `consumeKeyComponents.request` list replaces the
  configured list instead of adding to it. A mount that relied on both lists
  must name every field.
- Projects that run `npm run gen` must update the optional peer:
  `npm i -D oxc-parser@^0.156.0`.

## Upgrade notes (5.5.1)

See the [5.5.1 release notes](CHANGELOG.md). Most need no action:

- Projects that run `npm run gen` must update the optional peer:
  `npm i -D oxc-parser@^0.153.0`.
- When the password changed after the user was read, `user.generateToken()`
  rejects with a 400 `BadRequestError` (the same answer as a wrong password)
  instead of a Mongoose `VersionError` or `DocumentNotFoundError`. A catch you
  added for those around `generateToken` can go.
- Subclasses of `Auth` and `Role` may return a response from `middleware()`
  again.

## Upgrade notes (5.5.0)

See the [5.5.0 release notes](CHANGELOG.md) for everything new. Check these when
you upgrade:

- Logs are redacted by default: fields named `authorization`, `cookie`,
  `password`, `secret` or `token` are written as `[REDACTED]`. Your own
  `redact` list in `config/log.ts` replaces the default, so keep these names in
  it; `redact: []` turns redaction off.
- A few error responses changed. Field-error 400s always carry `message` and
  per-field arrays (safety-net `errors.<field>` used to be a string), every 500
  has one text, the default 404 text is `Not found`, and the `Role` and
  `RateLimiter` responses carry `error` codes. Tests that compare whole bodies
  may need updating.
- Errors thrown in middleware go through the error-handler registry: an
  `HttpError` from a middleware answers with its own status instead of a 500.
  The built-in `Auth`, `Role` and `RateLimiter` now throw instead of writing
  the response, so tests that call them directly must expect a thrown error.
- Built-in health endpoints answer at `/health/live` and `/health/ready`. Your
  own `controllers/Health.ts` replaces them; `GET /health` itself stays free.
- Counters of request-keyed rate limits (`consumeKeyComponents.request`) reset
  on deploy: their keys are now normalized and hashed.
- New: `npm run cli createEnv` creates `.env` with a fresh `AUTH_SALT` on a
  fresh clone.
- Deprecated, removed in v6: `usedAuthParameters` (now `authSchemes`), the
  positional `body` argument of `HttpError`, `RateLimiter.gerenateConsumeKey`,
  and `notVerified` in the unverified-login response.

## Upgrade notes (5.4.2)

See the [5.4.2 release notes](CHANGELOG.md) for all fixes. Most need no action:

- Projects that run `npm run gen` must update the optional peer:
  `npm i -D oxc-parser@^0.152.0`.
- `user.generateToken()` now rejects with a Mongoose `VersionError` when the
  stored password changed after the document was loaded; the built-in login
  answers this like a wrong password. Custom login flows should do the same.
- The HTTP server opens its port only after routes, `bootHttp` and error
  handlers are mounted; `startServer()` resolves once it is listening.
- `createuser --token` prints a usable session token; without the flag the
  command no longer creates a session.

## Authentication and cache upgrade notes (5.4.1)

See the [5.4.1 release notes](CHANGELOG.md) for all fixes, including model/validation
typing corrections and the optional-i18next declaration change.

The built-in registration and password-reset routes accept passwords of 15–128
Unicode code points, including spaces. Existing passwords remain usable at login.
To customize the length limits, extend the default in your application's
`src/config/auth.ts`:

```ts
import auth from '@adaptivestone/framework/config/auth.js';

export default {
  ...auth,
  passwordPolicy: { minLength: 15, maxLength: 128 },
};
```

The policy applies to the built-in HTTP routes; direct model writes and custom
password-change endpoints must enforce their own policy. Translate
`auth.passwordTooShort` and `auth.passwordTooLong` to customize the validation
messages (`min` and `max` are available as interpolation parameters).

With `consumeKeyComponents.route` enabled, rate limits use the registered route
and method. Case variants, encoded spellings, trailing slashes and different
parameter values share the same budget; implicit HEAD shares GET's budget.
A limiter mounted before routing shares one bucket per method, without splitting
by the requested URL. Upgrading resets existing rate-limit counters once; roll
out to all workers promptly so older workers cannot keep separate alias buckets.

Cache keys now include a `cache-v2` marker so strings and signed BigInts round-trip
without collisions. The upgrade starts with a cold cache; older keys expire under
their original TTLs. During mixed-version deployment, each version invalidates
only its own key space, so complete the rollout before relying on cross-worker
cache invalidation. Cache hit/miss logs no longer include keys or values.

## Generated types

The framework generates `genTypes.d.ts` (typed `getConfig`/`getModel`) and
per-controller `*.routes.gen.ts` files (typed handler signatures). Regenerate
them with:

```sh
node src/cli.ts generatetypes
```

Code generation needs the **optional peer dependency `oxc-parser`** — install it
as a devDependency in your project:

```sh
npm i -D oxc-parser
```

It parses your controller sources and is never loaded at runtime, so it stays
out of production installs (`npm ci --omit=dev`).

They are gitignored — regenerate after pulling (a fresh checkout is red in the
editor until the first run). In CI, guard against stale types with
`node src/cli.ts generatetypes --check`, which writes nothing and exits non-zero
if anything is out of date. The template wires this into its `check:types` script.

Starting with v5.2.0, a fully parenthesized controller-folder segment is an
organizational route group: `src/controllers/(group)/Reports.ts` keeps the
default `/reports` URL, while its generated file remains beside the controller.
Ordinary folders still contribute their lowercased URL segments.

## OpenAPI

Generate an OpenAPI 3.1 document from the same controller routes and request
schemas used at runtime:

```sh
node src/cli.ts openapi --output openapi.json
```

Zod request schemas describe their input shape. An unsupported individual
schema produces a contextual warning and safe fallback without removing healthy
routes from the document. See the full [OpenAPI guide](https://framework.adaptivestone.com/docs/openapi).

## Public API & stability

Only the subpaths listed under `exports` in `package.json` are importable as
`@adaptivestone/framework/<path>`; internal modules are intentionally not
exported. Exported paths follow semver in two tiers:

- **Tier 1 — stable:** `server.js`, `Cli.js`, `cluster.js`, `types.js`,
  `folderConfig.js`, `modules/*`, `models/*`, `controllers/*`, `tests/*`,
  `migrations/*`.
- **Tier 2 — extension surface:** `config/*`, `helpers/*`, and `services/*` — may
  change in a minor (with a deprecation cycle); pin to a minor if you import them
  directly. `config/*` is what you import to extend the framework's default
  config (e.g. `import http from '@adaptivestone/framework/config/http.js'`, then
  re-export an edited copy from your own `src/config/http.ts`).

## License

MIT
