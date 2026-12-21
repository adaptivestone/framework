# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [5.7.6] - 2026-12-21

### Added

- `migration/migrate --fail-on-lock` exits 1 when another run holds the lock. The default remains a successful skip for replicas.
- `Lock.acquireLease(name, ttlSeconds)` returns a handle with `renew()` and `release()`, or `false` when busy. Existing `acquireLock` and `releaseLock` keep their boolean results for anonymous locks.

### Fixed

- Long migrations renew their lock. A runner that loses ownership fails before starting another migration and cannot release its successor's lock.
- **Automatic index build failures are no longer silent.** Mongoose swallowed a failed index build (a conflicting index, or a unique index that meets duplicates). The framework now logs it at error level from the model's `index` event, once per failed build, with the model name and MongoDB's diagnostic; discriminators are reported under their own names. Startup does not wait for index builds and a failure stays non-fatal. With `autoIndex` off nothing is built, so nothing is reported.

## [5.7.5] - 2026-12-20

### Security

- Saving an existing user with a changed email clears verification, sessions and pending email links. Changing the password revokes prior sessions and recovery links, including for administrative updates. Newly issued recovery links expire after 30 minutes by default. Set `auth.passwordRecoveryTtlMinutes` to adjust this.
- JSON serialization of a standard `User` document omits the password and token arrays. Login responses carry `Cache-Control: no-store`.
- `Role` requires an array of non-empty role names when configured. A string can no longer grant access through a partial match.
- Request logs use the matched route template. Body parsing failures no longer include input fragments in the log. The default log masking list covers additional token fields, `saltSecret`, `Set-Cookie` and `X-Health-Token`. Winston metadata arguments receive the same masking as named fields.
- Multipart requests have a total size limit that includes part headers and boundaries. Each part also has a separate limit for header names and values. The existing file and field limits still apply.

### Fixed

- JSON preserves UTF-8 characters split across incoming chunks, including for mapped JSON media types.
- The `User` schema indexes verification and password recovery token hashes. Plan the index builds for large collections.

### Changed

- The lockfile now resolves Mongoose 9.13.6, rate-limiter-flexible 11.8.0, Sentry 11.28.0, i18next 27.2.15, Biome 2.6.11, TypeScript 7.1.2 and `mongodb-memory-server` 12.1.0. Code generation uses `oxc-parser` 0.163 in development. Application dependency ranges and optional peer requirements are unchanged.
- The test suite uses `mongodb-memory-server` 12 with a patched MongoDB driver. The optional test peer accepts both 11 and 12.

## [5.7.4] - 2026-12-06

### Fixed

- **The `runCluster` primary exits on its own under a process manager that forks it with an IPC channel.** Under pm2 in fork mode, for example, the primary stayed alive after its workers had stopped, until the process manager's timeout ran out and it was killed. It now closes the IPC channel once its workers are gone, so it exits with its own exit code (0 after a clean shutdown). Code right after `await runCluster(…)` can still call `process.send`; the channel closes on the next turn of the event loop.

## [5.7.3] - 2026-12-06

### Changed

- **Dependencies updated within their ranges** (lockfile), including Mongoose 9.13.2, rate-limiter-flexible 11.7.1, Sentry 11.23.0, i18next 27.2.11 and Biome 2.6.10. The `oxc-parser` dev dependency moves to 0.161; the optional peer range (`>=0.156.0 <1`) already allows it, and the generated types are unchanged.

### Fixed

- **zod validation messages get their i18n values.** A zod message that is an i18n key (for example set with `z.config({ customError })`) was translated without its values, so `"Min characters: {{min}}"` rendered the placeholder as is. zod issues now carry `params` with the names yup uses: `min` and `max`, `length` for an exact length, `more` and `less` for exclusive bounds (`.gt(0)`, `.positive()`, `.lt(10)`), and `values` for enum and literal options, joined with `, ` as yup does. `values` is zod 4 only: zod 3 reports these options with other codes. A zod 4 date bound is passed as a `Date`, as yup does. A custom refinement keeps its own `params`. The submitted value is never included. Other Standard Schema validators are unchanged.
- **The OpenAPI export of yup schemas keeps their bounds.** String `min`/`max`/`length` become `minLength`/`maxLength`, array ones `minItems`/`maxItems`, number `min`/`max` become `minimum`/`maximum`, and `moreThan`/`lessThan` (also `positive()`/`negative()`) `exclusiveMinimum`/`exclusiveMaximum`. `email()`, `url()` and `uuid()` set `format`. Only the first `matches()` sets `pattern`, and only when its regex has no flags and is valid in Unicode mode. A bound given as a `ref()` is left out.
- **A middleware that rejects without a reason stops the request.** An async middleware that threw or rejected with a falsy reason (such as `undefined`, `null`, `0`, `''` or `false`) was treated as if it had called `next()`, so the rest of the chain and the handler ran. It now answers like any other middleware error. Calling `next()` with no argument still continues.
- **A signal before `cli.run()` stops the CLI.** The SIGTERM and SIGINT handlers are installed when the `Cli` is constructed, not when `run()` starts, so app code between `new Cli(…)` and `cli.run()`, such as its own `server.init()`, is covered: a signal there emits `'shutdown'` and exits with 143 or 130. Before, the signal had no handler; with Node as PID 1 in a container, it was dropped and the process ran until it was killed.

## [5.7.2] - 2026-11-29

### Added

- **CLI commands stop cleanly on SIGTERM and SIGINT.** The standalone CLI (`new Cli(…).run()`) handles both signals for its whole run. By default a signal emits `'shutdown'` and exits with 128 + the signal number (143 for SIGTERM, 130 for SIGINT), during startup too. A command that needs time to finish sets `static stopGracePeriodMs`: the first signal then aborts `this.signal`, an `AbortSignal` every command has (never aborted outside the CLI), and the command's return value sets the exit code as usual. When the period runs out, or a second signal comes, the CLI exits with 143 or 130. If the app or the command listens for the signal itself (`process.on('SIGTERM', …)`), the CLI leaves the signal to it. Before, the CLI had no handlers: a command died without `'shutdown'`, and in a container where Node runs as PID 1 it ignored the stop signal until it was killed. Commands run with `app.runCliCommand` inside a server are unchanged.
- **`config/mongo` passes driver options to `mongoose.connect`.** `options` goes to every connection, and `cliOptions` is merged over it key by key (not deep) when the process runs a CLI command, for example `options: { socketTimeoutMS: 30_000 }` with `cliOptions: { socketTimeoutMS: 0 }` for long migrations. Values are passed as given, `0` and `false` included; a key set to `undefined` in `cliOptions` removes the option, so the connection string decides. When the connection string and the options set the same option, the MongoDB driver resolves it. An `appName` in the options wins over `MONGO_APP_NAME` (which the CLI sets for each command); without one, `MONGO_APP_NAME` is used as before. An app with its own `config/mongo.ts` adds the keys there, because its file replaces the framework's.

### Changed

- **Dependencies updated within their ranges** (lockfile): rate-limiter-flexible 11.6.2.

### Fixed

- **Yup: an unknown key named like an `Object.prototype` member no longer answers 500.** A request whose body or query had an extra key such as `constructor`, `toString`, `valueOf`, `hasOwnProperty` or `__proto__` failed on every route with a yup `request` or `query` schema: yup (1.7.1) looks keys up in the schema's fields with a plain property read and threw a `TypeError`. Such keys are now stripped like any other unknown key, in nested objects, arrays and `lazy` schemas too; a field the schema declares under such a name is kept.
- **A CLI startup failure is reported once.** A failed Mongo connection was logged by the connection, again by the model setup, and a third time by the entry point. Now `Cli.run()` logs a startup failure (config, command loading, models, the connection) once, through the logger or, before the logger exists, the console. It then emits `'shutdown'` and resolves `false`, so the entry point exits 1 without printing it again. `initAllModels({ waitForConnection: true })` no longer logs a failed connection: it rejects, and the caller reports it. The HTTP server's connection failure is still logged once.

## [5.7.1] - 2026-11-29

### Changed

- **Dependencies updated within their ranges** (lockfile), including Mongoose 9.13.1, Sentry 11.20.0, rate-limiter-flexible 11.6.1, `@redis/client` 6.4.0, i18next 27.2.10 and Biome 2.6.9. The `oxc-parser` dev dependency moves to 0.160; the optional peer range (`>=0.156.0 <1`) already allows it, and the generated types are unchanged.

### Fixed

- **Starting the server no longer computes a password hash.** 5.7.0 computed the hash that makes an unknown-account login as slow as a wrong password whenever the HTTP server started: one scrypt per start, test servers included, also in apps that never use the built-in login. Now the first unknown-account login computes it instead of checking against it, at the same cost of one scrypt, so nothing runs at start and there is nothing to configure.
- **The `File` type from `types.js` no longer turns into `any` in apps.** Since 5.7.0 it was built from the upload parser's types, which the framework has only as a development dependency, so an app without `@types/formidable` got `any` with no error under `skipLibCheck: true` (with `skipLibCheck: false`, a missing-declaration error inside the framework). `File` is now the framework's own type, with `filepath`, `originalFilename`, `mimetype` and `size` (`originalFilename` is `undefined` for an octet-stream upload without `X-File-Name`); apps that added `@types/formidable` only for it can remove it. The parser's other members (`newFilename`, `hash`, `toJSON()`, …) are no longer on the type, and `new File(…)` no longer compiles; `instanceof File` works as before.

## [5.7.0] - 2026-11-22

### Added

- **Route handlers can return their response instead of writing to `res`.** `HttpResponse` from `services/http/responses.js` builds typed response values: `json`, `text`, `bytes`, `stream`, `redirect`, `empty`, and `native` for a Web `Response`. A handler returns one (`return HttpResponse.json(201, user)`) and the framework sends it. The status comes first and keeps its literal type, so `Promise<JsonResponse<201, UserDto>>` describes the handler. A status a kind cannot use fails to compile and throws a `RangeError` at runtime: informational statuses, 204/205/304 anywhere but `empty`, and 206 (`native` sends a Web `Response` with the status it has; for one that came from `fetch`, the encoding, length and digest headers of a body `fetch` decoded are dropped; a ranged 206 is passed on as received). Set the media type with `contentType` (`HttpResponse.json(422, problem, { contentType: 'application/problem+json' })`) and other headers with `headers`. JSON, text and bytes are sent like `res.json` / `res.send`, with the same `ETag` and charset. Headers already on the response (security headers, CORS) stay: a returned header replaces one of the same name, `set-cookie` is appended and `vary` merged. A stream sends its status and headers with its first chunk, so an error before that chunk is answered like a thrown error. A client that disconnects stops the stream's source, also while a chunk is still pending (an async generator finishes its current step first). A source yields a new chunk object each time: chunks are not copied, so reusing one buffer corrupts the body. Errors are still thrown (`throw new NotFoundError(…)`), and handlers that write to `res` keep working. A handler that has already sent through `res`, or piped the returned stream into it, and also returns a response gets an error logged, and the returned response is not sent.
- **`transformResponse` reshapes every response the framework renders.** Pass it to the `Server` constructor (and to `configureTestServer` in tests) to rewrite responses in one place, for example to wrap JSON bodies in an envelope: `transformResponse: (response) => response.kind === 'json' ? HttpResponse.json(response.status, { data: response.body }, { headers: response.headers, contentType: response.contentType }) : response`. It receives the response a handler returns (the built-in `Auth`, `Home` and `Health` answers included), validation and other error responses, and the 404 and 405 pages, plus `{ req }`, and returns the response to send. A response written to `res` directly is not covered: one a handler writes itself, the CORS preflight 204, the rate limiter's 500 for a broken setup, and the plain 500 sent when an error response itself cannot be written. It must be synchronous; if it throws or returns anything but an `HttpResponse`, the error is logged and the original response is sent. A stream response the transform replaces with another body is cancelled. A replacement that wraps the original stream reads it itself, and is responsible for stopping it when the client disconnects.
- **Error handlers can return an `HttpResponse`.** A handler registered with `registerErrorHandler` may return `HttpResponse.json(…)` or any other response instead of `{ status, body }`, for example to answer `application/problem+json`. `{ status, body, headers }` results keep working. `resolveError` also returns the `response` that will be sent. An override of `HttpServer.resolveError` should return it too, and must change `response` itself to change the answer: when it is present, `status`, `body` and `headers` no longer decide what is sent.
- **Validation, routing, body-parsing and server errors carry an error code.** Clients can branch on `error` instead of the translated `message`: validation 400s and the Mongoose safety-net 400s answer `VALIDATION_FAILED`, the malformed-URL 400 `MALFORMED_URL`, the unparsable-body 400 `MALFORMED_BODY`, the 404 `NOT_FOUND`, the 405 `METHOD_NOT_ALLOWED`, the 413 `PAYLOAD_TOO_LARGE`, the 415 `UNSUPPORTED_CONTENT_TYPE` and the 500 `SERVER_ERROR`. The codes are exported as `FRAMEWORK_ERROR_CODES` from `services/http/httpErrors.js`. Statuses and messages are unchanged; tests that compare whole bodies need the new `error` field. The built-in `Auth` and `Health` controllers' own answers (for example the wrong-password 400) are not part of this and are unchanged.
- **A `'beforeShutdown'` event lets the app close long-lived connections.** On SIGTERM or SIGINT the server stops accepting new connections, then calls the `app.events.on('beforeShutdown', …)` listeners as `emit` does (no arguments) and waits for them, async ones included, for at most 3 seconds, then drains the HTTP server. Close WebSocket and other long-lived connections there: they are not idle, so they kept the drain open until the 10-second forced exit (exit code 1, and `'shutdown'` never ran). A listener that throws or rejects is logged and does not stop the shutdown. `'shutdown'` is unchanged.
- **`HttpError` subclasses for 422, 429, 500, 502 and 503.** `UnprocessableEntityError`, `TooManyRequestsError`, `InternalServerError`, `BadGatewayError` and `ServiceUnavailableError` from `services/http/httpErrors.js` take a message or the details object, like the other subclasses, for example `new TooManyRequestsError({ message, headers: { 'Retry-After': '30' } })`.
- **`passwordPolicyIssues` applies `auth.passwordPolicy` in your own password endpoints.** From `helpers/passwordPolicy.js`: `passwordPolicyIssues(password, field)` returns the issues the built-in registration and password reset produce (the `auth.passwordProvided`, `auth.passwordTooShort` or `auth.passwordTooLong` key with its `min`/`max` params), or an empty list. Throw them as `new BadRequestError({ code: 'VALIDATION_FAILED', message, errors: issues })` to answer the same translated 400.

### Changed

- **Request-body errors go through the error-handler registry.** The 413 for an oversized body and the 400 for a body that cannot be parsed are passed on as `HttpError`s, so a handler you register for `HttpError` (or `Error`) now sees them and can reshape them. Status and message are unchanged. An Express error middleware that an app mounts itself (for example in `bootHttp`) now receives these errors before the framework answers them.
- **The built-in `Auth`, `Home` and `Health` handlers return their response** instead of writing to `res`. Responses are unchanged, except that the `Auth` answers without a body (register 201, verify and recover 200) no longer send `Content-Type: application/json`, and an Express `json replacer` no longer sees them. Overrides that write to `res` keep working and keep compiling. For an override that calls the built-in handler:
  - Return its result: `return super.postLogin(req, res)`. The built-in handlers now declare `HttpResponse | Response` as their result, so an override annotated `Promise<Response>` that returns the built-in result no longer compiles: widen the annotation or drop it.
  - One that calls it without returning the result (`await super.postLogin(req, res)`, or the same call without `await`) still answers with that response for now and gets a one-time `ASF_DEP_DROPPED_RESPONSE` warning; v6 will not send a response that was not returned.
  - The response of such a call is sent when the override finishes, not when the built-in handler does. Code after the call runs before the response goes out, and if it throws, the client gets the error response instead. Waiting inside the override for `res` to finish never completes.
  - After the call, `res.statusCode` still shows the built-in answer's status, but nothing has been sent yet (`res.headersSent` is false).
  - The built-in handler no longer calls `res.json` or `res.status`. A wrapper around `res` that changed what it sends no longer has an effect, and a status set on `res` before the call is replaced by the built-in status. Change the returned response instead.
  - An override that answers through `res` itself should do so before it returns; otherwise the built-in response can be sent first.
  - A built-in handler used directly as an Express route handler, outside the framework's routes, no longer answers by itself.
- **Framework-built JSON responses set their own `Content-Type`.** The 404, 405 and 415, the validation and body-parser errors, the 500 and the built-in `Auth`, `Home` and `Health` answers are sent as `application/json`, replacing a `Content-Type` set on `res` earlier (for example by a middleware calling `res.type(…)`). Before, they kept it. To send another media type on the responses it sees, set `contentType` in `transformResponse`.
- **An error-handler result must be a valid response.** A `{ status, body }` result from a `registerErrorHandler` handler is now sent as a JSON response, so a status a JSON response cannot carry (206, or outside 200–599) counts as a failed handler: it is logged and answered with the 500. Before, 206 was sent as given. Statuses that never carry a body (204, 205, 304) are still sent without one. Such a result also sets its own `Content-Type`: `application/json`, or the `Content-Type` in its `headers`, replacing one set on `res` earlier. A result whose `body` is `undefined` no longer adds a `Content-Type` and no longer answers 304 to a conditional request, and a 304 result no longer gets an `ETag`. A `Set-Cookie` in its `headers` is added to the cookies already on the response and `Vary` is merged; before, both replaced what was there. A result without a body is sent without one, so an Express `json replacer` no longer sees it.
- **Request-validation 400s go through the error-handler registry.** A handler registered with `registerErrorHandler` for `ValidationError` (from `services/validate/ValidationError.js`) can now reshape the 400 answered when a route's `params:`, `request:` or `query:` schema rejects the input, for example `registerErrorHandler(ValidationError, (err) => HttpResponse.json(422, { errors: err.message }))`. With no such handler the framework answers the same 400. A handler registered for `Error` (a catch-all) now receives these validation errors too: return `null` for a `ValidationError` to keep the default 400.
- **A 5xx `HttpError` is logged at `error`.** A thrown `HttpError` with a status of 500 or above (for example a 502 for a failed upstream) is logged at `error`, so it reaches production log levels and Sentry. Other `HttpError`s stay at `verbose`.
- **A cluster worker that exits cleanly outside a shutdown is logged as a warning**, with the number of workers left. `runCluster` does not restart it, so the cluster runs with less capacity; it was logged at `info`.
- **`ASF_DEP_USEROLD` fires only when the app uses `UserOld`**: on the first `getModel('UserOld')`, or when an app model extends it. Before, every app got it at boot, because the framework loads its own models, along with the "old type model" log line.
- **Dependencies updated within their ranges** (lockfile), including Mongoose 9.12.3, Sentry 11.16.0, rate-limiter-flexible 11.5.0, i18next 27.2.4 and Biome 2.6.8. The `oxc-parser` dev dependency moves to 0.159; the optional peer range (`>=0.156.0 <1`) already allows it, and the generated types are unchanged.

### Fixed

- **A cluster worker finishes its `'shutdown'` teardown.** After the HTTP drain, a worker closed its IPC channel in a way that makes Node exit it at once, so the async parts of the `'shutdown'` listeners (closing Redis and Mongo, flushing the logger) were cut off while the exit still reported 0. Workers of `runCluster` and of pm2 cluster mode now exit when the teardown ends, as a single process does. A handle that is never closed now shows up as it does for a single process: the worker is forced to exit with code 1 after 10 seconds, unless the process manager kills it first (pm2's `kill_timeout`, or a `runCluster` `shutdownTimeoutMs` below 10 seconds).
- **`application/octet-stream` bodies have a size limit again.** 5.6.1 stopped applying `maxFieldsSize` to them so that `maxFileSize` would, but the parser checks its file limits only on multipart parts, so such a body had no size limit at all and was written to the temp directory in full. The parser runs before routing and authentication, so any client could send one to any URL. It is now answered with the 413 above `maxFileSize` (20 MB by default), or `maxTotalFileSize` if lower, whether the length is declared or the body is streamed.
- **A failed temp-file write for an `application/octet-stream` body no longer crashes the process.** The parser handled such an error (disk full, a missing `uploadDir`) only for multipart uploads; for an octet-stream body it was an uncaught exception that took the server down. The request now fails with the parser's 400, as a multipart upload does.
- **The files of one multipart field keep the order they were sent.** They came in the order their uploads finished writing, so several files under one field could reach the handler in another order, and a per-file error such as `media[2]` could point at the wrong file.
- **The rate limiter's Redis setup error names `redis.url`.** A malformed `redis.url` (`REDIS_URI`) makes the Redis client throw when it is built. The limiter then answers 500 on its routes, as when `@redis/client` is missing; its error now says so and names `redis.url`, where it only asked whether the package was installed.
- **The rate limiter warns when requests share one bucket by accident.** With `ip` disabled in `consumeKeyComponents`, a request that has none of the enabled identities (no user, no configured `request` field) is keyed by the route alone, so all such requests share one bucket, for example every logged-out caller of a login route. The limiter now logs a warning naming the route, once per mount. Keys are unchanged. A mount with every identity disabled is an intended per-route budget and does not warn.
- **`User.generateToken` no longer requires an email.** Issuing a session token never used it, so users without an email could not get a token from this method.
- **The framework's `ru` catalog has every framework text.** The `http`, `middleware`, `health` and `password` messages were missing from it. The framework does not load this catalog for your app, which reads only its own `locales` folder: to answer these messages in Russian, copy the keys from `dist/locales/ru/translation.json` in the package into your app's `ru` file.
- **The login-timing hash is computed when the server starts, not on the first unknown-account login.** That first login used to pay for it and was slower than the others. The hash is now computed in the background when the HTTP server starts listening. This costs one password hash per HTTP process at start; a login that arrives before it finishes waits for it.
- **Codegen warns when a `get routes()` annotation can break the generated request types.** An annotation such as `RouteParams` widens the route shapes, so every request type of that controller failed to compile with no hint. Use `satisfies RouteParams` on the returned object instead.
- **Yup validation issues no longer carry values a `ref()` resolves.** For `oneOf` / `notOneOf` with a `ref()`, such as the documented `repeatPassword: string().oneOf([ref('password')])`, the issue params kept the referenced field's value (the plaintext password), so an error handler that logs issues would write it out. It is dropped, with yup's internal `spec`.
- **A list or object sent to a trimmed yup string answers 400.** `string().trim()`, `.lowercase()` and `.uppercase()` threw a `TypeError` on an array or object (a multipart field sent twice, or `{"phone": ["…"]}`), which was answered with the 500 and an error log. The yup driver now answers such values with the validation 400; any other error is still a 500.
- **The `File` type has the upload fields.** `File` from `types.js` now types `filepath`, `mimetype`, `originalFilename` and `size`; before, a `File` annotation resolved to the global web `File`. The value, used with `instanceof`, is unchanged.
- **Corrected advice:** `YupFile`'s deprecation note and warning recommended `z.instanceof(File)` and similar checks, which reject every upload because a file field arrives as an array; they now check the array as a whole, so an error stays under the field name. The `config/http.ts` note no longer suggests raising the parser limits with per-mount `RequestParser` params, which cannot work. The generated-file header names `node src/cli.ts generatetypes`.

## [5.6.1] - 2026-11-15

### Changed

- **The optional `oxc-parser` and `i18next` peers accept their current releases.** `oxc-parser` is now `>=0.156.0 <1` instead of `^0.156.0`, which rejected each new weekly 0.x release with `ERESOLVE`; code generation output with 0.158.0 is byte-identical. `i18next` is now `^26.0.1 || ^27.0.0`. i18next 27 changes defaults that affect an app's own translations (an empty translation falls back instead of rendering blank, `/` is no longer escaped in interpolated values; see its [migration guide](https://www.i18next.com/misc/migration-guide#v26.x.x-to-v27.0.0)). The framework passes `fallbackLng` from `config/i18n.ts`, so i18next 27's new `fallbackLng` default does not apply.
- **Cache misses now return the same serialized representation as cache hits.** Dates become strings, `toJSON()` is respected, and undefined object properties are omitted on the first call too; BigInts remain supported. A non-positive or `NaN` TTL still bypasses caching and returns the callback's original value.
- **Middleware schemas inherited from parent controllers are now validated on child routes.** Invalid input that previously bypassed these schemas receives the usual validation 400.
- **User session token lookups have an index on `sessionTokens.token`.** Existing deployments with automatic index creation enabled build it on startup; plan the index build for large user collections.

### Added

- **CLI argument descriptors accept `sensitive: true`.** Such values are replaced with `[REDACTED]` before generating the Mongo application name or its hash; `createuser` marks its password this way. Ordinary arguments, boolean flags, the existing long-name hash format, and an explicit `MONGO_APP_NAME` are preserved.
- **`http.requestParser.mediaTypes` parses other media types as JSON or urlencoded.** It maps a media type to `'json'` or `'urlencoded'`, on top of `application/json`, any `+json` type and `application/x-www-form-urlencoded`. The default config maps `application/csp-report`, so browser CSP violation reports are parsed instead of answered with 400. An app's own `config/http.ts` replaces the framework's, so add the entry there: `mediaTypes: { 'application/csp-report': 'json' }`. Keys match case-insensitively, and mapped bodies share the `maxFieldsSize` limit.

### Fixed

- **An unavailable Redis no longer stalls cache reads or delays rate limiting.** Cache operations fail softly while the connection is pending, and the rate limiter immediately uses its memory insurance limiter. Redis cache TTLs now use milliseconds, so fractional seconds work.
- **Cluster workers drain requests when shutdown signals are delivered more than once**, then disconnect their IPC channel. The primary no longer mistakes a signal exit with a null code for a nonzero exit code.
- **Fatal crashes give Sentry a bounded opportunity to flush before exiting.** The source transport import also resolves correctly when running TypeScript directly, and calling `getModel` before initialization reports the intended diagnostic.
- **Missing or empty model passwords are no longer hashed as login credentials**, and malformed stored password hashes with an incorrect decoded length are rejected.
- **Method-scoped middleware runs in declaration order**, including overlapping wildcard and exact scopes.
- **Mounted routes retain their own parameter names.** Sibling controller mounts that share a parameter position no longer borrow the first controller's name, including handlers without explicit parameter metadata.
- **Applied migrations remain applied after a `.js`/`.ts` extension change.** `syncindexes` also handles models registered from subdirectories, and type generation supports framework/model files outside the consumer root, including hoisted installations.
- **Trusted forwarded IP addresses accept validated IPv4/IPv6 addresses with ports.** Binary `application/octet-stream` uploads use the configured file-size limit; CORS regexes with `g`/`y` flags match consistently across requests; pagination accepts numeric exponent notation while retaining integer page and limit values.
- **Lock waiting recognizes logically expired records**, without requiring MongoDB's TTL cleanup to remove them first.
- **Test teardown drops its database before closing MongoDB.** The shipped test helpers drain HTTP requests, wait for the models' background collection builds, drop the per-suite database, then emit shutdown and disconnect. A build that finished after the drop used to recreate the database; a failed drop now fails the teardown hook instead of being ignored.
- **`TranslationFunction` accepts the i18next 27 translator.** i18next 27 types `t(key)` and `t(key, options)` as separate signatures, so assigning an i18next 27 instance or its `t` to `I18nBaseInstance`, `TI18n` or `TranslationFunction` failed to compile (TS2322). `TranslationFunction` makes the same split, which still fits i18next 26. A call that passes an options value that may be `undefined` no longer compiles, as with i18next 27's own types; pass the options only when they are defined.
- **`ValidationError` compiles under `skipLibCheck: false`.** Importing `ValidationError` (from `services/validate/ValidationError.js`) in an app with `skipLibCheck: false` failed with TS2416 inside the framework's own declaration, because its widened `message` was hidden behind a `@ts-expect-error` that does not reach the `.d.ts`. The class is still an `Error` at runtime. `registerErrorHandler` and `ErrorHandlerFn` now also accept it as an error class.
- **Dependencies updated within their ranges** (lockfile), including Mongoose 9.12.1, Sentry 11.12.0 and rate-limiter-flexible 11.4.1. The Sentry update removes four moderate audit findings.

## [5.6.0] - 2026-10-27

### Changed

- **Code generation now requires `oxc-parser` `^0.156.0`.** Projects that run `npm run gen` should update their optional development peer with `npm i -D oxc-parser@^0.156.0`. Runtime-only consumers do not need it.
- **Route validators are built at boot, not per request.** Each `params:`, `request:` and `query:` schema (route-level and middleware-declared) resolves its `ValidatorDriver` once when the route is registered. A schema no driver matches now fails `startServer()` with the migration message prefixed by the controller and route (before: a 500 on the first request). Register custom drivers (`ValidateService.register`) before `startServer()`, at module scope as documented — a driver registered inside the `bootHttp` hook no longer reaches already-registered routes.

### Fixed

- **A static route no longer hides a `:param` route that has the request's method.** With `GET /events/new` and `DELETE /events/:slug`, `DELETE /events/new` answered 405 (`Allow: GET, HEAD`) instead of reaching the `:slug` route, so a slug equal to a sibling static segment could not be deleted or updated. Matching now skips a static (or `:param`) route that lacks the method and tries the next candidate, as in Express. A 405 is answered only when no route matching the path has the method, and its `Allow` header lists the methods of all of them (`GET, HEAD, DELETE` for `POST /events/new` above). The same applies to `{*splat}` routes, including the empty-rest match (`PUT /files` reaching `PUT /files/{*path}` next to `GET /files`). Static segments still win for the methods they define.
- **Password recovery and email verification persist in one write.** `recoverPassword` and `verifyUser` used to consume the token in one `save()` and apply the change in a second, so a failing second save (a validator on a customized `User` model, a transient database error) burned the link without resetting the password or verifying the account. `getUserByPasswordRecoveryToken` and `getUserByVerificationToken` take an optional `{ save: false }` that removes the token from the returned document only; the built-in routes use it and save once, so a failed write leaves the same link usable for a retry. The default call still consumes and saves.
- **A `NaN` cache TTL no longer stores a never-expiring entry.** `cache.getSetValue(key, fn, NaN)` (for example `(expiresAt - Date.now()) / 1000` with an `undefined` expiry) skips the cache like a zero or negative TTL. Before, the memory driver stored the value, never read it as expired, and re-armed its cleanup timer every millisecond.
- **A per-mount `RateLimiter` `consumeKeyComponents.request` list replaces the configured one.** The middleware parameters were deep-merged with array concatenation, so `[RateLimiter, { consumeKeyComponents: { request: ['phone'] } }]` on top of a config `['email']` keyed on both fields, and `[]` could not turn the component off. Arrays now replace, as in the config loader.
- **A Mongoose `ValidationError` thrown inside a request schema is no longer answered as a field-error 400.** `ValidationError.isValidationError` also requires the framework's `issues` array, so a validator that calls `Model.validate()` and lets the Mongoose error escape goes through the error-handler registry (its safety net, or a 500) instead of a 400 whose `errors` was Mongoose's message string, which embeds the submitted values.
- **`getModel` nudges about a plural name once per name** instead of on every call, so a singular model ending in `s` (`Address`, `Status`) no longer warns on every request.
- **`TranslationFunction` accepts the i18next 26.5 translator.** i18next 26.5 split its `t(key, defaultValue, options?)` signature into two overloads, so assigning an i18next instance or its `t` to `I18nBaseInstance`, `TI18n` or `TranslationFunction` failed to compile (TS2322). `TranslationFunction` makes the same split. Calls are unchanged, and earlier i18next 26 releases still fit.

## [5.5.1] - 2026-10-06

### Changed

- **Code generation now requires `oxc-parser` `^0.153.0`.** Projects that run `npm run gen` should update their optional development peer with `npm i -D oxc-parser@^0.153.0`. Runtime-only consumers do not need it.

### Fixed

- **A login racing a password change no longer needs its own catch.** When the stored password changed after the user was read, `user.generateToken()` now rejects with a `BadRequestError` that answers exactly like a wrong password (`400 { message: 'User/password not valid' }`, translated via `auth.errorUPValid`), instead of a raw Mongoose `VersionError` or `DocumentNotFoundError`. A custom login handler that did not catch those answered 500. Code that catches them around `generateToken` should catch `BadRequestError` instead.
- **Subclasses of `Auth` and `Role` can answer with a response again.** 5.5.0 narrowed their `middleware()` return type to `Promise<void>`, so a subclass returning `res.status(…).json(…)` failed to compile (TS2416). They declare the base `Promise<void | Response>` again.

## [5.5.0] - 2026-10-03

### Added

- **`hashSecret` / `verifySecret` for short codes.** E-mail login, SMS and reset codes are too short for `hashToken`: a leaked SHA-256 of a 6-digit code is reversed in under a second. `hashSecret(code, { purpose })` from `helpers/crypto.js` returns a base64url HMAC-SHA256 keyed from `AUTH_SALT`, so a leaked hash is useless without the secret, and `verifySecret(code, stored, { purpose })` checks a candidate in constant time. `purpose` names the feature; a hash made for one purpose never verifies under another. Rotating `AUTH_SALT` invalidates outstanding codes. Keep `hashToken` for long random tokens and `hashPassword` for passwords.
- **CORS can expose response headers to browser code.** Browsers hide every response header except a few basic ones from cross-origin JavaScript, so a web app could not read `Retry-After` on a 429. The new `http.corsExposedHeaders` config (and the `exposedHeaders` parameter of the `Cors` middleware) sends `Access-Control-Expose-Headers` on responses to allowed origins. It defaults to `['Retry-After']`; an app that sets its own array replaces the default, so keep `Retry-After` in it.
- **`HttpError` can carry an error code, a translation key and field errors.** Pass a details object instead of the message: `new ConflictError({ code: 'ALREADY_CONFIRMED', i18nKey: 'accounts.errors.alreadyConfirmed', message: 'Already confirmed.' })` answers `{ error: 'ALREADY_CONFIRMED', message }`, with the message translated from `i18nKey` when the request's locale has it and the English `message` otherwise. The `i18nKey` is never sent to the client, and the English text is used literally (never interpreted as i18next syntax). Field errors go in `errors` (`{ field: 'msg' | ['msg'] }`, or validation issues with `params`) and are answered exactly like request validation: `errors: { field: ['msg'] }`, with i18n-key messages translated. `code`, `i18nKey` and `errors` are optional and readable on the error (`err.code`, `err.i18nKey`, `err.issues`). For a fully custom response, pass `{ message, body }`: `body` is sent as-is, `message` only goes to the log, and `body` cannot be combined with `code`, `i18nKey` or `errors` (TypeScript rejects it; at runtime `body` wins and a one-time warning `ASF_HTTP_ERROR_BODY_MIXED` names the ignored fields). Handlers you register for `HttpError` classes still run first.
- **Built-in health endpoints.** `GET /health/live` answers `{ status: 'ok' }` whenever the process serves requests, and `GET /health/ready` also pings MongoDB (1 s timeout), answering 200 `{ status: 'ok', checks: { mongo: 'ok' } }` or 503 with `'error'` and no details. Point liveness probes at `/live` and readiness or deploy checks at `/ready`. Set `HEALTH_TOKEN` (`config/health.ts`) to require the token as an `X-Health-Token` header or `?token=` query parameter (for load balancers that cannot send headers); a missing or wrong token gets 401. Successful probes are no longer request-logged; failures are logged at `warn`. The endpoints come from a built-in `Health` controller: add your own `controllers/Health.ts` to extend or replace it. `GET /health` itself stays free, so an existing app route there keeps working. An app that already has its own `controllers/Health.ts` replaces the built-in controller, so `/health/live` and `/health/ready` are not served until that class extends the built-in `Health` (from `controllers/Health.js`) and keeps its routes.
- **`timingSafeEqualStrings(a, b)` compares secrets in constant time.** Exported from `helpers/crypto.js` for tokens, API keys or webhook secrets you check yourself: unlike `===`, its timing reveals neither where the strings differ nor the secret's length.
- **Log redaction, on by default.** Values of the log fields named in the new `redact` list of `config/log.ts` are replaced with `[REDACTED]` before any transport sees them (console, Sentry and custom transports), at any depth and in any letter case. The default list is `authorization`, `cookie`, `password`, `secret` and `token`, so `logger.info('Code sent', { email, token })` no longer writes the token. Message text is never rewritten, so pass sensitive values as fields rather than inside the message. Your own array replaces the default one, so keep these names when you add yours; `redact: []` turns redaction off. The caller's objects are not modified. The same `redact` setting carries over to the v6 logger.
- **`createEnv` CLI command.** `npm run cli createEnv` creates `.env` for a fresh clone: it copies `.env.example` and fills its `AUTH_SALT` line with a newly generated secret (or writes just `AUTH_SALT` when there is no example file). It does nothing when `.env` already exists, so it never overwrites secrets and is safe to run before every `dev` start. The secret is written to the file only, never printed or logged.
- **More framework responses can be translated.** The 404, 405 (`Method not allowed`), 415 (`Unsupported Content-Type`) and malformed-URL 400 texts now go through the request's translator, under `http.notFound`, `http.methodNotAllowed`, `http.unsupportedContentType` (with a `{{types}}` placeholder for the accepted content types) and `http.malformedUrl`. The built-in auth controller's messages also fall back to English when a request has no translator.
- **Unverified login has an error code.** The 400 for a correct password on an unverified account now carries `error: 'EMAIL_NOT_VERIFIED'`, so clients can branch on the code instead of a flag.
- **`HttpError` can set response headers.** Pass `headers` in the details object, for example `throw new HttpError(429, { message: 'Too Many Requests', headers: { 'Retry-After': '30' } })`. Your own error handlers can return `headers` next to `status` and `body` too.
- **Error codes on the role and rate-limit responses.** The `Role` 401 now carries `error: 'AUTH001'` (the same code as the `Auth` 401: the client has to log in), the `Role` 403 carries `error: 'NO_ACCESS'`, and the `RateLimiter` 429 carries `error: 'TOO_MANY_REQUESTS'`. These bodies gain an `error` field; messages and status codes are unchanged.

### Changed

- **Field-error responses always carry `message` and per-field arrays.** Request validation 400s and the Mongoose safety-net 400s now answer `{ message: 'Validation failed', errors: { field: ['msg'] } }`. Validation 400s gained `message` (translatable via `http.validationFailed`), and the safety nets also switched their values from a string to an array, matching validation. Clients reading `body.errors.<field>` as a string from a safety-net response must read the first array element; tests that compare whole bodies need the new `message`.
- **One text for every 500, and a readable 404.** Errors in a handler answered "Platform error. Please check later or contact support" while other server errors answered "Something broke!". Both now answer "Something went wrong. Please try again later." under the `http.serverError` key, so one translation covers every 500. The default 404 text is "Not found" instead of "404". Apps that translate `http.notFound` or `http.serverError` are unaffected.
- **Errors thrown in middleware go through the error-handler registry.** Before, any error from a middleware became a 500, even an `HttpError`. Now the final error handler resolves it the way it resolves handler errors: an `HttpError` answers with its own status and body, and handlers you register with `registerErrorHandler` apply. The built-in `Auth`, `Role` and `RateLimiter` middleware now throw `UnauthorizedError`, `ForbiddenError` and `HttpError(429)` instead of writing the response themselves. Clients get the same response (plus the new `error` codes above), and you can now reshape it, for example `registerErrorHandler(UnauthorizedError, …)` changes every 401 from `Auth`. If your tests call these middleware directly and inspect `res`, expect a thrown error instead.

### Deprecated

- **Middleware `usedAuthParameters` is renamed to `authSchemes`.** The new name says what it declares: how requests send the credentials the middleware reads (a bearer token, an API-key header). The OpenAPI generator still reads a custom middleware that overrides only `usedAuthParameters`, with a one-time `DeprecationWarning` (`ASF_DEP_MW_USED_AUTH_PARAMETERS`), and `GetUserByToken.usedAuthParameters` still returns its schemes. The old name is removed in v6.
- **The positional `body` argument of `HttpError` and its subclasses.** Use the details object instead: `{ message, errors }` for field errors (`new HttpError(422, { message: 'Unprocessable', errors: { csv: 'row 17 malformed' } })`), or `{ message, body }` for a fully custom response. The old argument still works, logs a one-time `DeprecationWarning` per class (`ASF_DEP_HTTP_ERROR_BODY`), and is removed in v6. A plain message string (`new NotFoundError('Boat not found')`) is not deprecated.
- **`RateLimiter.gerenateConsumeKey` is renamed to `generateConsumeKey`.** The misspelled name still works and is removed in v6. A subclass that overrides the old name keeps its custom key and gets a one-time `DeprecationWarning` (`ASF_DEP_RATE_LIMITER_KEY_METHOD`).
- **`notVerified: true` in the unverified-login response.** Read `error === 'EMAIL_NOT_VERIFIED'` instead; the flag is removed in v6.

### Fixed

- **OpenAPI no longer marks public routes as requiring a token.** Every route behind `GetUserByToken` was documented with a required `security`, including public ones such as login and register, so generated API clients demanded a token there. `GetUserByToken` only reads a token, so on its own it now documents auth as optional (`security: [{}, …]`, meaning anonymous requests are valid too). A route is documented as requiring auth when any middleware in its chain rejects requests without a user: the built-in `Auth` and `Role`, or your own middleware with the new `static get requiresAuth()` returning `true`. The schemes a middleware reads credentials from are now declared with `static get authSchemes()` (formerly `usedAuthParameters`).
- **Generated config types keep env keys that an app config spreads from a framework config.** An app `config/auth.ts` like `{ ...originalAuth, isAuthWithVerificationFlow: false }` lost `saltSecret` from its `getConfig('auth')` type whenever `AUTH_SALT` was unset during `generatetypes` (typically in CI), and kept it as `string` where it was set, so type checks passed locally and failed in CI. The generator now also reads the framework config file your config overrides and types such keys `string | undefined` in every environment; a key you give a value in your own file keeps that value's type. A `?? ''` fallback added only to keep the key in the type can be removed.
- **Spelling variants no longer get separate rate-limit budgets.** `consumeKeyComponents.request` keyed on the raw body, so with a per-e-mail limit (`ip: false, request: ['email']`) every variant such as `Foo@x.com`, `FOO@x.com` or ` foo@x.com` got a fresh budget while the app's lookup treated them as one account. Each configured field is now Unicode-normalized (NFKC), trimmed and lowercased; blank values and non-scalar values (objects, arrays) are ignored. Field names and values are hashed into the key, so values of different fields no longer share a bucket and request values (often e-mails) no longer appear in stored keys or the 429 log line. Upgrading resets existing counters for request-keyed limiters; finish the rollout across workers promptly. A normalizing middleware placed before `RateLimiter` for this purpose can be removed. For stricter rules (dots, `+tags`, accents), override `generateConsumeKey`.

## [5.4.2] - 2026-10-01

### Added

- **`createuser --token` prints a usable session token again.** Since 5.0.0 tokens are stored hashed and the command logs only identifiers, so the session it created on every run could never be used. Without the flag the command now creates no session; with `--token` it issues one and prints the raw token once to stdout, never to the logger.

### Changed

- **Code generation now requires `oxc-parser` `^0.152.0`.** Projects that run `npm run gen` should update their optional development peer with `npm i -D oxc-parser@^0.152.0`. Runtime-only consumers do not need it.
- **Optional peers accept the new majors.** `@sentry/core` / `@sentry/node` accept `^10.34.0 || ^11.0.0` (Sentry 11 needs Node 20.19+), and `vitest` accepts `^4.0.0 || ^5.0.0` for the `setupVitest` helper. Existing installs keep working; no action needed.

### Fixed

- **A login racing a password reset no longer gets a session.** `generateToken` now saves on the condition that the stored password hash is still the one on the document, so a login whose password check started before a reset answers "User/password not valid" instead of issuing a 30-day token for the old password. The 5.4.1 fix covered only logins that also upgraded the hash. Custom flows that call `generateToken` on a stale document now get a Mongoose `VersionError` (or `DocumentNotFoundError` with versioning disabled) instead of a session.
- **Concurrent logins and logouts no longer overwrite each other.** Issuing a token rewrote the whole session array whenever an expired token was stored, so two simultaneous logins failed one with a 500, and a logout landing during a login came back to life. Tokens are now appended atomically and expired ones removed with a separate update. Pending changes on the document are still saved with the token, as before.
- **A repeated `lng` query parameter no longer answers 500.** `?lng=a&lng=_` reached i18next as an array and failed every route with an error-level log. Non-string detector values are now ignored.
- **An unsupported language no longer stops language detection.** `X-Lang: de` with only `en`/`ru` configured ended detection with the fallback language, hiding a supported `?lng=ru`. Detection now continues to the next detector when the value's language is not in `i18n.supportedLngs`.
- **The HTTP server accepts connections only once the app is ready.** It used to listen from the `HttpServer` constructor, before controllers, `bootHttp`, the 404 page and the error handler were mounted, so early requests got Express's HTML 404. `startServer` now calls the new `httpServer.listen()` last and resolves after the port is bound.
- **In-memory cache entries with long TTLs no longer vanish.** A TTL above about 24.8 days overflowed Node's timer and the entry expired after 1 ms. Entries now store their expiry time, checked on every read.
- **An oversized streamed body gets a 413 instead of a connection reset.** The parser now stops reading and answers 413 with `Connection: close`; a body over the declared-length limit also closes the connection rather than being drained.
- **Pagination rejects pages that overflow.** A `page` of hundreds of digits parsed to `Infinity`; the query schema now reports it as not a number, and the middleware falls back to page 1 whenever `skip` would not be a safe integer.
- **CORS keeps other `Vary` values and always varies by `Origin`.** The middleware replaced any existing `Vary` header and set it only for allowed origins, so a shared cache could serve a response without the allow-origin header to an allowed origin.

## [5.4.1] - 2026-09-11

### Fixed

- **Core TypeScript consumers compile without the optional i18n packages.** Published request, validation, user-mail and i18n-service types now use dependency-free translation interfaces, so importing `helpers/appInstance.js` no longer requires `i18next` with `skipLibCheck: false`. The packed-package smoke test compiles those surfaces with both `i18next` and `i18next-fs-backend` absent. Ordinary string keys, defaults and interpolation remain typed; object/detail results require narrowing. Base-instance methods still return the real i18next object at runtime, but expose a smaller structural type: consumers needing vendor-specific methods or resource-aware types can explicitly assert it as `import('i18next').i18n` after installing the peers. This supersedes the 5.4.0 `skipLibCheck` workaround.

- **Request limits cannot be bypassed by Content-Type parameters.** Parser selection uses the normalized media type; JSON with a `multipart` parameter stays bounded, and multipart boundaries containing `json` keep the multipart parser. Oversized streamed bodies cannot reach handlers even when parsing finishes during stream destruction.
- **Equivalent URLs share rate-limit budgets.** Registry middleware receives the registered route template, and rate keys use method/template instead of the concrete URL. Case, encoding, trailing-slash and parameter variations no longer obtain fresh budgets; implicit HEAD shares GET's budget.
- **Password rehashing cannot overwrite a concurrent reset.** Opportunistic upgrades compare the hash that was verified; a concurrent password change cancels the stale login.
- **Cache hits preserve strings and signed BigInts.** Escaped markers replace the ambiguous `123n` encoding. Routine cache logs no longer include cached values or keys.

- **Nested model IDs now follow the schema at every depth.** Plain nested objects inside arrays and single subdocuments no longer promise generated IDs; explicitly declared nested `_id` paths are retained, and array-wrapper `_id: false` is honored. Reading a disabled hydrated subdocument ID now has type `undefined` instead of `never`.
- **Field type overrides work with both array spellings.** `TsTypeOverride` now applies inside `{ type: [...] }` as well as bare arrays, retaining separate stored and hydrated value types, including subdocument `toObject()` results.
- **Model inference respects schema options.** Custom `typeKey` definitions and top-level `_id: false` now flow through document inference and nested corrections, including array elements and lean queries. Explicitly declared IDs remain available.
- **Generated request/query types include middleware validation outputs.** Later required fields replace earlier types; optional fields retain the possibility of an earlier value. Array, scalar, and nullable outputs keep their actual types, and content-type branches remain correlated after middleware validation. Nullish route query schemas are treated as absent.
- **A single validated request/query output retains its shape.** Arrays, scalars, and null are passed to handlers intact. Multiple validation outputs must be plain objects and keep the existing ordered shallow merge; incompatible combinations now produce a configuration error through the normal 500 handler. Content-type maps likewise require object outputs and add their discriminator without mutating the validator's returned object.

- **A schema that turns the `id` virtual off, or defines its own `id` path, no longer gets a phantom `id: string` on its documents.** The hydrated document type intersected `{ id: string }` unconditionally — a leftover from before Mongoose added the virtual to its own inference (9.1, refined in 9.4), which now supplies `id: string` itself and honours both a `schemaOptions` `id: false` and a real `id` field. The forced intersection won over both: with `id: false`, `doc.id` was typed `string` while the runtime value is `undefined`; with `id: { type: Number }`, it was `string` while the runtime value is a number. The intersection is gone, so the document follows the schema in both cases and the default case is unchanged (`doc.id` is still `string`). A custom `id` _virtual_ is a different matter: it is still intersected with Mongoose's default `id: string`, so one that returns anything other than a string collapses to `never` — declare it as a path or rename it. Type-level only. Pinned by the new `idVirtual.ts` fixture in the model-typing compile gate.

- **A single-nested subdocument spelled `field: { type: { … }, _id: false }` no longer carries a phantom `_id` on hydrated documents.** Mongoose disables the generated `_id` for both spellings — the `_id: false` beside `type:` and the one inside it — but the hydrated-type correction unwrapped the `type:` wrapper before checking for the marker, so the sibling spelling kept an `_id: Types.ObjectId` the runtime never sets, while the inside spelling was handled. The marker now survives the unwrap. The raw and lean surfaces were already correct and are unchanged; a subdocument without `_id: false` keeps its generated `_id` as before. Type-level only. Pinned in the `nestedPathIds.ts` fixture, which now covers both spellings on both surfaces.

- **Virtuals that are not a plain zero-argument getter no longer type as `never`.** The virtual mapper understood only `get()` with no parameters, so a getter declared with Mongoose's `(value, virtual, doc)` arguments, a set-only virtual, and a populate virtual (`{ options: { ref, localField, foreignField } }`, no getter) all resolved to `never` — which is assignable to anything, so wrong code compiled silently. The rules are now: a getter's return type wins whatever its parameters; a set-only virtual takes its setter's value type plus `undefined` because it has no getter; a virtual with neither (populate virtuals) is `unknown`, because the populated shape is not knowable from the schema — narrow it, or intersect the document type at the call site. Virtuals with setters remain writable even when declared `as const`; getter-only virtuals retain their existing modifiers. Type-level only. Pinned by the new `virtualShapes.ts` fixture.

### Changed

- **Code generation now requires `oxc-parser` `^0.149.0`.** Projects that run `npm run gen` should update their optional development peer with `npm i -D oxc-parser@^0.149.0`. Runtime-only consumers do not need it.

- **New passwords default to 15–128 Unicode code points.** Built-in registration and reset share `auth.passwordPolicy.minLength` / `maxLength`; spaces and Unicode are allowed. Existing login passwords remain valid. Applications with custom model writes or password endpoints must apply their own validation. New translation keys: `auth.passwordTooShort` and `auth.passwordTooLong` (parameters `min` / `max`).
- **Deployment note:** rate-key changes reset counters once. The lossless cache codec uses a new `cache-v2` key space and starts cold; old keys expire naturally. Mixed versions maintain separate cache entries/invalidation and rate counters, so complete the rollout across workers promptly.

- **Behavior change (types) — a model resolved by runtime name is queryable now, and `AppModel` is a single model type instead of a union.** `AppModel`, the type behind `getModelOrThrow(name)` and behind `getModel()` for the framework's own model names, was the union of the legacy `AbstractModel`-based model type and the `BaseModel`-derived one. TypeScript cannot resolve Mongoose's overloaded finders on such a union, so `find`, `findOne` and `findById` were compile errors on exactly the path meant for names known only at runtime, while `create`, `updateOne`, `deleteMany` and `countDocuments` happened to compile. `AppModel` is now the `BaseModel`-shaped model type; legacy `AbstractModel` models are stored under the same type until v6 removes them. Two things can stop compiling. Because the raw document type is the base shape (`_id` plus timestamps), `create({ … })` with an object literal carrying other fields is now rejected by the excess-property check, where the union let it through — write through a runtime-name model with `new Model(obj)`, a typed value, or a cast to the concrete model type when you know it; `getModel('Name')` with codegen remains the fully typed path. And an `AbstractModel`-based model (`myModel.mongooseModel`) is no longer assignable to `AppModel` — cast at that boundary, as the framework now does internally. Type-level only; runtime resolution is unchanged. Pinned by the `appModelLookup.ts` codegen fixture, which now exercises the finders and asserts the type is not `any`.

## [5.4.0] - 2026-09-01

### Deprecated

- **`email.greeating` → `email.greeting`.** The greeting key the shipped email templates emit had carried a typo since it was introduced. The templates now emit the correctly spelled `email.greeting`; a catalog that only translates the old `email.greeating` keeps working — it is honoured as a fallback (new key → old key → the English default) until v6 removes it. Translate the new spelling going forward.

### Fixed

- **`configureTestServer` now works in the documented arrangement — the boot no longer beats the preload that declares the options.** node:test runs a root `before()` registered from a `--import` preload immediately, synchronously inside the `before()` call — while the preload's module graph is still evaluating. The shipped setup glue therefore booted the test server, and closed the options window, during its own import; the preload's module body — where the 5.3.3 snippet places the `configureTestServer` call, below its hoisted imports — ran only afterwards, so every test file died on the helper's own "must be called before the test server boots" guard. The glue's `before()` hook now yields one microtask before booting, resuming after the whole preload graph has evaluated, so the documented snippet (setup-glue import above, call at module scope below) works as written. One arrangement remains out of reach: a preload that awaits at top level before calling — deferral cannot outwait arbitrary async work — and the guard's error message now names the fix for it (move the call into a separate module imported before the setup glue). Pinned by a spawned-runner regression test that executes the documented preload arrangement under `--test`.

### Added

- **The test suite is type-checked now — `npm run check:types:tests`.** `tsconfig.json` excludes `src/**/*.test.ts` from the build, so no test file had ever been through `tsc`; a first run surfaced 164 errors. The new `tsconfig.tests.json` extends the build config with the tests included (fixtures stay out — they carry deliberate module augmentations and are already checked in isolation by `ModelTyping.typecheck.test.ts` and `routeTypes.golden.test.ts`), and CI runs it alongside `check:types`. Two things it caught, both silent until now: 20 `it()` calls still used Vitest's `it(name, fn, timeout)` signature, which node:test ignores — every one of those per-test timeouts, up to 240s, had quietly been running under the global 10s cap and is now declared as `it(name, { timeout }, fn)`; and `assertThrowsLike` / `assertRejectsLike` in `tests/assertions.js` matched error _classes_ at runtime while typing the argument as a plain function, so `assertThrowsLike(fn, MyError)` failed to compile. The parameter now accepts constructors.

- **The shipped test bootstrap now accepts project `Server` options, so `bootHttp` runs under test.** `Server` takes exactly two things — `folders` and the `bootHttp` hook — and the test bootstrap passed only the first, hardcoding `new Server({ folders })`. Every project that wires app-wide HTTP behavior in `bootHttp` (error handlers via `registerErrorHandler`, ad-hoc routes, Express middleware) therefore ran its tests against a server that had none of it: a mapped 400 in production showed up as a 500 under test, with nothing reporting the difference. Declare them with `configureTestServer` from `tests/testHelpers.js`, at module scope in the preload that imports the setup glue:

  ```ts
  import { configureTestServer } from '@adaptivestone/framework/tests/testHelpers.js';
  import '@adaptivestone/framework/tests/setupNodeTest.js';

  configureTestServer({ bootHttp: (app) => { /* same wiring as production */ } });
  ```

  `folders` stays owned by the bootstrap (it resolves those from the `TEST_FOLDER_*` env vars). Calling it after the server has booted throws rather than silently doing nothing — a late call cannot retroactively wire the running server, and a silent skip is exactly the failure this fixes. Also closes a coverage hole: `bootHttp` shipped in 5.1 with no test exercising it end to end, for the same reason.

- **Built-in middleware messages are now translatable — and can no longer leak a raw key.** The six messages the shipped middleware return were hardcoded English with no way for an app to reword or translate them. Each is now emitted with an i18n key **and** the current English text as its in-code default, so responses stay byte-identical unless the app's locale files actually define the key:

  | Key                                       | Default (English)                                                                                                                     |
  | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
  | `middleware.auth.notLoggedIn`             | Please login to application                                                                                                           |
  | `middleware.role.userRequired`            | User should be provided                                                                                                               |
  | `middleware.role.noAccess`                | You do not have access                                                                                                                |
  | `middleware.rateLimiter.tooManyRequests`  | Too Many Requests                                                                                                                     |
  | `middleware.requestParser.entityTooLarge` | Request entity too large. Your upload exceeds the allowed size or count limits.                                                       |
  | `middleware.requestParser.parseError`     | Error to parse your request. You provided invalid content type or content-length. Please check your request headers and content type. |

  Nothing is added to the framework's own locale files — the in-code default is the single English source of truth, and a key present in the app's locales always wins, so existing translations keep working unchanged. The default also holds in every degenerate case: i18n disabled (the fallback translator now honours `defaultValue` instead of handing back the key), a request with no i18n at all, or a `t()` that returns a non-string. Custom middleware get the same behavior from the new protected `translate(req, key, defaultValue)` helper on `AbstractMiddleware`. Machine-readable fields are untouched — the auth 401 still carries `error: 'AUTH001'` — and the rate limiter's 500 `RateLimiter error` stays hardcoded, as it reports a misconfigured limiter to operators rather than something the caller can act on. With `saveMissing: true` in `config/i18n.ts`, a request that hits one of these messages writes the English default into `<lng>/translation.missing.json`, giving translators a ready-made starter file.

- **The 404 and 500 fallback responses joined the translatable set.** `HttpServer`'s two sinks — the 404 for a path no route matched, and the generic 500 that finalizes an unhandled error — answered with hardcoded JSON. Both now emit an i18n key with the current English text as its in-code default, exactly like the middleware messages above:

  | Key                | Default (English) |
  | ------------------ | ----------------- |
  | `http.notFound`    | 404               |
  | `http.serverError` | Something broke!  |

  Same semantics: nothing is added to the framework's locale files, a key present in the app's locales wins, and the English default holds when i18n is disabled, when the request carries no i18n at all, or when `t()` returns a non-string — so untranslated responses stay byte-identical. Status codes are untouched, as is the guard that hands a 500 arriving after the response already started to Express's own finalizer.

- **Bun 1.4+ is now a supported runtime.** The same application code runs on Bun through its Node compatibility layer and the existing Express adapter — no Bun-specific build, no `Bun.serve` path, no dependency pin or override. 1.4.0 is the declared floor because it is the first stable Bun that imports the Mongoose/BSON dependency graph the framework resolves; `engines` now declares `bun: >=1.4.0` alongside `node: >=24.0.0`, which npm and Bun both read as alternative runtime constraints. CI runs two new jobs on the floor and on latest stable Bun: the framework suite (`npm run test:bun`) and a packed-consumer smoke test (`npm run smoke:bun`) that installs the published tarball with `bun install`, imports every public entry point, checks the exports map still blocks internal subpaths, boots a `Server` against a real MongoDB, serves a request, runs Mongoose create/read/update/delete and shuts down clean. Node remains the primary runtime and is unaffected.

  Two things stay Node-only, and are documented in `README.md`. **`cluster.js` / `runCluster`** imports fine under Bun but only the Node path is tested — run single-process under Bun. **Node's test-runner CLI**: Bun implements the `node:test` API but not `node --test`, so a Bun project runs its suite with `bun test` plus the framework's existing preloads instead of the Node flags. Four framework test files need `mock.module()` (Node's `--experimental-test-module-mocks`), which Bun does not implement ([oven-sh/bun#5090](https://github.com/oven-sh/bun/issues/5090)); they are the only exclusions from the Bun run and are named in the README. Every other test passes on both runtimes. One further Bun quirk worth knowing when writing tests: `assert.deepStrictEqual` reports any `Proxy` — which is what a Mongoose array is — as unequal, so spread it first (`[...doc.tags]`).

### Changed

- **Behavior change — a framework message whose key is missing now falls back to English instead of leaking the raw key, and `i18next` is optional.** The built-in auth controller, its request validation and the shipped email templates emitted bare i18n keys with no default, so an app whose locale files did not carry the key answered with `auth.messageSome` or `email.registered` in place of a sentence — the example project copied 3 of 26 keys and hit exactly that. Every framework-emitted key now travels with its current English text as an in-code `defaultValue` (validation issues carry it in `params`, which `ValidateService` already forwards to `t()`), so a key present in your locales still wins and existing translations are byte-identical, while a miss reads as English:

  | Key                                  | Default (English)                                                          |
  | ------------------------------------ | -------------------------------------------------------------------------- |
  | `auth.emailProvided`                 | Email must be provided                                                     |
  | `auth.emailValid`                    | Email is not valid                                                         |
  | `auth.passwordProvided`              | Password must be provided                                                  |
  | `auth.passwordValid`                 | Password is not valid,only a-z,A-Z,0-9,!,@,#,$,%,ˆ,&,*,(,),_,+,{,},[,],<,> |
  | `auth.passwordRecoveryTokenProvided` | Password recovery token must be provided                                   |
  | `auth.nickNameValid`                 | Nick name is not valid,only a-z,A-Z,0-9                                    |
  | `auth.nameValid`                     | Name is not valid                                                          |
  | `auth.errorUPValid`                  | User/password not valid                                                    |
  | `auth.nicknameExists`                | User with such nickname already exists                                     |
  | `auth.recoveryEmailSent`             | If an account exists for this address, a recovery email has been sent.     |
  | `auth.verificationEmailSent`         | If an account exists for this address, a verification email has been sent. |
  | `email.notVerified`                  | Your email is not verified                                                 |
  | `email.registered`                   | User with such an email already registered                                 |
  | `email.alreadyVerifiedOrWrongToken`  | Your email is already verified or your verification token is wrong         |
  | `email.passwordRecovery`             | Recovery password                                                          |
  | `email.passwordChanged`              | Password changed                                                           |
  | `email.greeating`                    | Dear user                                                                  |
  | `password.wrongToken`                | Password recovery token is not valid                                       |

  `password.wrongToken` is the one message that never had a catalog entry at all — a wrong recovery token answered with the literal string `password.wrongToken` — so its English text is new. The in-code default is now the single English source of truth: the keys above were removed from the framework's `en/translation.json` (what remains there has no emit site in the framework, so nothing covers it), and `ru/translation.json` still ships in full and still wins for `ru` requests.

  `i18next` and `i18next-fs-backend` move from dependencies to **optional peer dependencies**, the treatment `@redis/client`, `yup` and `oxc-parser` already got. **Install both only if you actually translate** (`npm i i18next i18next-fs-backend`); the default `i18n.enabled: true` no longer implies they are present. They are still imported lazily and only when i18n is enabled, so a fresh install serves every framework message in English with no translation engine at all; the first request that needs a translator logs one warning — naming both packages and the `enabled` flag — and then falls back for the rest of the process, rather than repeating per request or failing the request. `getI18nBaseInstance()` (the raw i18next instance) still rejects with that message for callers that require the real thing. Consumers who type-check with `skipLibCheck: false` will see `Cannot find module 'i18next'` reported inside the framework's `.d.ts` files if the package is absent — the same trade-off the other optional peers already carry; keep `skipLibCheck: true` (what the project template ships) or install the packages.

- **The shipped email templates are now JavaScript template modules, and the built-in auth mails require `@adaptivestone/framework-module-email` >= 2.1.** `recovery` and `verification` shipped as `.pug` files, which rendered only because the email module used to bundle Pug; v2 dropped every bundled engine, so on module v2 an app that triggered password recovery or email verification without registering a Pug engine got a render failure instead of a mail. Each template file is now a small module whose default export turns the render data into the rendered string — `html`, `subject` and `text` per template folder — which module 2.1 renders with its built-in module engine. `tsc` compiles them into `dist`, and `postbuild` no longer copies `src/services/messaging` wholesale: the email module picks its renderer from the on-disk extension, so a raw `.ts` sitting next to the compiled `.js` could be handed to a consumer that cannot run it. A published template folder now holds compiled `.js` only, which the packaging smoke test asserts and renders. `folders.emails` overrides are unchanged — an app still points at its own folder and ships `.ts` (run natively), `.js` (compiled) or any extension it registers an engine for. The `peerDependencies` range narrows from `^1.0.0 || ^2.0.0` to `^2.1.0` to match: **an older module renders the new defaults as an unknown-extension error, exactly the failure the `.pug` defaults already produced there, so no working setup regresses.** The module stays an _optional_ peer — an app that never sends the built-in auth mails still needs none of it. The data a template receives is typed by `TEmailTemplateData` (`locale`, `t`, `link`, `editor`, plus anything `globalVariablesToTemplates` adds), which ships compiled in `dist` but is not on the package `exports` map yet.

- **The shipped email HTML now declares the language it is written in.** `recovery` and `verification` hardcoded `<html lang="en">` while every sentence inside already followed the request locale, so a Russian mail still announced itself as English to screen readers, mail clients and translation prompts. Both templates now render `lang` from the `locale` the email module passes in — escaped like every other interpolated value — and fall back to `en` when it is absent or empty.

### Fixed

- **Plain nested paths carried a phantom `_id` on hydrated documents.** Mongoose builds a subdocument, and generates an `_id` for it, only for the `{ type: { … } }` spelling; a plain nested object (`name: { first: String, last: String }`) is a path grouping that never gets an `_id` at runtime. `InferHydratedDocType` types both the same way, intersecting `{ _id: ObjectId }` onto nested paths too — so `doc.name._id` compiled for a value that is always `undefined`, and assigning the real runtime shape (`doc.name = { first: 'Ada' }`) was a type error on a property Mongoose will never persist, pushing consumers to `Omit<…, 'name'>` bridges or `unknown` casts at every nested-path call site. The framework's hydrated correction — which already strips the `_id` Mongoose adds to `_id: false` subdocuments — now also drops it from plain nested paths, at any depth, using the same no-`type`-wrapper discriminator the override pass uses. Real single-nested subdocuments keep their `_id`, and the raw/lean/create surfaces are untouched: those already matched runtime exactly. The framework's own `User.name` was affected.

- **Verification emails were hardcoded Russian.** `verification/{subject,html,text}` carried Russian sentences and not a single `t()` call, so every app sent `Верификаия емейла` to every user whatever their locale — and the HTML greeted `#{username}`, a variable the auth flow never passes, so the greeting rendered empty for everyone. The three templates now mirror `recovery`: English text, every string emitted through `t(key, { defaultValue })` so a key present in your locales wins and a miss reads as English, and the greeting taken from the existing `email.greeating` key instead of a phantom variable.

  | Key                        | Default (English)                              |
  | -------------------------- | ---------------------------------------------- |
  | `email.emailConfirm`       | Email confirmation                             |
  | `email.verify`             | Verify email                                   |
  | `email.verifyInstructions` | To verify your email address, follow the link: |
  | `email.greeating`          | Dear user                                      |

  `email.emailConfirm` and `email.verify` were already in the locale files with no emit site anywhere; now that they are emitted their English text lives in code like every other framework message, so the two keys were dropped from `en/translation.json`. `ru/translation.json` still wins for `ru` requests and now carries a Russian `email.verifyInstructions` of its own. Values interpolated into the HTML body are escaped, which the template language used to do implicitly.

- **An auth mail for a user with no email address is now a logged `false` instead of a crash or a mail to nobody.** `email` is optional on both `User` and `UserOld`, but `sendVerificationEmail` and `sendPasswordRecoveryEmail` went straight to minting a token and handing `this.email` to the mailer: `User` rejected with `Email is required` from the token helper it calls first, and `UserOld` hashed the literal string `undefined` into a token, saved it on the user, and then called `mail.send(undefined)`. All four methods now check the address first, report `Cannot send <kind> email: user has no email address` through the same logger that already reports a missing mailer module, and return `false` — the value every call site handles.

### Removed

- **Three dead framework locale keys.** `auth.errorUExist`, `auth.errorUAlready` and `auth.noAccessRights` had no emit site left anywhere in the framework — nothing could produce them — so they are gone from both `en/translation.json` and `ru/translation.json`. An app that defines the same keys in its own locales is unaffected: the framework never looked them up.

- **Two more dead framework locale keys.** `auth.userProvided` and `email.newPassword` had no emit site in the framework either. `auth.userProvided` was quoted only by a benchmark fixture, which now carries its English text as an in-code `defaultValue` like every framework message does, so nothing looks the key up any more. Both are gone from `en/translation.json` and `ru/translation.json` — that leaves `en`'s `email` namespace empty, so it went with them. An app that defines the same keys in its own locales is unaffected.

## [5.3.2] - 2026-08-08

### Fixed

- **A controller whose only schema was `params:` got no typed `req.appInfo.params`.** Emitting the generated `routes` type alias — and the controller self-import that makes it resolvable — was gated on some route declaring a `request:` or `query:` schema. A params-only controller therefore produced no alias, and its `appInfo.params` override was silently dropped, degrading the field to the permissive base `Record<string, unknown>` (handlers reading it saw `unknown`). Controllers that also declare a body or query schema were unaffected, which is why 5.3.0's fixtures missed it. Pinned by a new params-only golden fixture.

## [5.3.1] - 2026-08-08

### Fixed

- **Single-nested subdocuments dropped `TsTypeOverride` on the raw surface entirely.** A field marked `TsTypeOverride<…>` inside a subdocument declared in the `{ type: { … } }` form kept its plain inferred type on raw, lean and create surfaces — `lean.description.short` was `string` rather than the overridden locale map. `ApplyTsOverrides` recursed into the wrapper object, whose own keys are `type`/`_id`, so every inner key failed the `K extends keyof Schema` alignment and fell through unchanged. It now unwraps the single-nested definition before recursing. Plain nested paths (`organizer: { name: … }`, no `type` wrapper) were never affected, which is why this went unnoticed; `HasTsOverride` needed no change, as it walks every key blindly and already saw markers through the wrapper. Independent of `_id: false` — it affected every single-nested subdocument.

- **`_id: false` single-nested subdocuments exposed the RAW type override on their hydrated surface.** A field marked `TsTypeOverride<TRaw, THydrated>` inside a single-nested subdocument declared with `_id: false` resolved to `TRaw` on a hydrated document instead of `THydrated` — e.g. `doc.description.short` typed as the stored locale map rather than `string | LocaleMap`, forcing a cast at every read. `CorrectHydratedSubdocumentElement` re-derives the subdocument type from the schema and called `MaybeApplyOverrides` without a surface argument, which defaults to `'raw'`; it now passes `'hydrated'` explicitly, like the two top-level builders already did. Top-level fields were never affected, and the path only runs for `_id: false` schemas, so nothing else changes. Pinned by a new case in the `tsTypeOverride` tsc-gate fixture.

## [5.3.0] - 2026-08-08

### Added

- **Routes can now validate and coerce their path params with a `params:` schema.** Path params were the last request input the framework never checked — `request:` covers the body and `query:` the query string, but `:id` segments arrived as raw strings straight from the matcher. A route may now declare `params:` with any Standard Schema validator; it is validated before the handler runs, a failure is a **400** with the framework's usual `{ errors: { <param>: [...] } }` shape, and the validated, coerced result lands on `req.appInfo.params` — parallel to `.request` and `.query`. Raw `req.params` is deliberately untouched and keeps its Express string values, so nothing existing changes: the two surfaces are separate on purpose. Codegen types the validated surface from the schema's output (`req.appInfo.params.n` is a `number` where `req.params.n` is still a `string`); generated output is byte-identical for routes that declare no `params:`. Route-level only — middleware contribute body/query schemas but never param schemas.

  ```ts
  '/person/:id': {
    handler: this.getOne,
    params: z.object({ id: z.string().regex(/^[0-9a-fA-F]{24}$/) }),
  }
  ```

- **The OpenAPI generator now types path parameters from the route's `params:` schema.** Path parameters were emitted from the URL pattern alone, always as `schema: { type: 'string' }`. When a route declares `params:`, each matching parameter now carries that schema's introspected JSON Schema (pattern, numeric bounds, enum, format) through the same `toJsonSchema` driver seam that already documents `request:` and `query:`. Parameters stay `required: true` regardless of the schema's optionality — a path param is part of the URL by construction, and OpenAPI 3.1 forbids an optional one. A param the schema omits, or a schema no driver can introspect, degrades to the previous `string` (with the usual containment warning) rather than dropping the route. A `params:` key with no matching path segment is reported as a warning — it can never be populated at runtime.

### Changed

- **`oxc-parser` is now an optional peer dependency — action required if you run code generation.** It is a native (napi) package used only by the codegen front end (`astExtract`/`astConfig`), reachable only through the `generatetypes` command, and it was never loaded at runtime — yet every production install carried it and its platform binary (~3 MB, about 11% of the installed footprint). It is now loaded lazily and declared optional, so `npm ci --omit=dev` no longer pulls a native binary the app will never call. **Projects that run `npm run gen` must add it as a devDependency** (`npm i -D oxc-parser`); the command fails with that exact instruction if it is missing. Same treatment already given to `@redis/client` and `yup`, and the packaging smoke test now asserts the package stays absent from a default install.

- **Behavior change — a Mongoose `CastError` caused by client input is now a 400 instead of a 500.** Passing an unvalidated path param to Mongoose (`findById(req.params.id)` with a malformed id) threw a `CastError`, which — being a sibling of `ValidationError`, not a subclass — the v5.1 validation safety net structurally could not see, so it surfaced as `500 Platform error` and was logged at `error` with a full stack. A standalone `CastError` is now resolved through the error-handler registry: when the rejected value is one the client actually supplied (matched by value against the path params and the validated body/query), it becomes a **400** keyed by that public input name, logged at `warn`. A cast failure on a server-computed value matches nothing and keeps its honest 500 at `error` — a genuine server defect is never blamed on the caller. The message is rebuilt from the cast `kind` (`Must be a valid id`), so neither the rejected value nor the internal model path (`_id`) reaches the response; the `warn` log line is sanitized the same way. Declaring a route `params:` schema still produces a better 400 earlier, with wording you control — this floor only covers the routes that declare none.

- **The framework's own test suite now runs on Node's built-in test runner.** All framework tests, assertions, parameterized cases, timers, spies, and module mocks have moved from Vitest to `node:test`; `npm test` now emits native JUnit and LCOV reports, and the test workflow is pinned to Node 26. Vitest remains an optional peer dependency, and the public `tests/setupVitest.js` / `tests/globalSetupVitest.js` adapters remain available for consumer projects. Native-runner consumers should preload `@adaptivestone/framework/tests/setupNodeTest.js` and use `--test-global-setup=@adaptivestone/framework/tests/globalSetupNodeTest.js`. The published runtime requirement remains Node 24 or newer; Node 26 is the development and CI test runtime.

### Fixed

- **Plugin-reshaped model fields can now declare different raw and hydrated types.** `TsTypeOverride<TRaw, THydrated = TRaw>` keeps its existing one-type behavior by default, while plugins with a stored shape that differs from their document getter can opt into both surfaces. Raw values drive create/casting inputs and lean results; hydrated values drive loaded documents, including nested objects and `DocumentArray` elements. This remains a generic, compile-time-only extension point—the framework does not special-case plugin options such as `intl: true`. A locale plugin can therefore accept a stored `{ en, fr }` map while exposing `string | LocaleMap` from its stateful hydrated getter, without per-call model casts.

## [5.2.2] - 2026-08-01

### Added

- **Model typing regression coverage now includes complex schema and document patterns.** Compile-only fixtures cover required-message fields, nested generated-id documents, fields named `type`, reusable schema fragments, document and query middleware, plugin-shaped values, populated nested refs, aggregation projections and facets, `$locals`, typed `$model<T>()`, and custom timestamp configurations.
- **Dependency-free schemas can now describe their OpenAPI shape explicitly.** `defineSchema(validate, { jsonSchema })` accepts a JSON Schema object or factory without adding a validator dependency. Runtime validation remains callback-driven; the optional shape is consumed through the existing Standard Schema driver and can be reused by application or framework-owned schemas. Every `toJsonSchema()` call returns a copy, so a shared schema object cannot be mutated through a generated document.

### Fixed

- **Generated config types no longer freeze homogeneous arrays to their current length.** Runtime samples such as one CORS origin, two preload entries, nested numeric lists, or repeated object records now emit reusable `T[]` shapes instead of fixed-length tuples, so ordinary indexing and different environment-specific lengths remain valid. Genuinely heterogeneous arrays still emit tuples to preserve their distinct positional types, and empty arrays remain `unknown[]` because codegen has no element evidence.
- **Generated model lookups now reject misspelled and arbitrary names.** `IApp.getModel()` accepts only framework-owned names plus the application model-name map emitted into `genTypes.d.ts`, so an unknown literal can no longer fall through to a broad `string` signature; a union of valid names resolves to the corresponding union of model types. Runtime-selected names use the new `getModelOrThrow(name)` API, which returns a model without a `false` branch and throws a guided error when the model is unavailable while remaining precise for generated names.
- **Model documents now distinguish raw schema values from hydrated Mongoose values.** `GetModelTypeFromClass` and `GetModelTypeLiteFromSchema` previously reused `InferRawDocType` for both sides, so a hydrated subdocument array looked like a plain array: generated `_id` and defaulted paths were demanded when calling `push()`, while runtime `DocumentArray` methods such as `create()` and `id()` were missing. Hydrated documents now use Mongoose's hydrated schema inference, preserving `DocumentArray`, Mongoose array, and `Map` APIs; `create()`, `push()`, and `splice()` accept values that Mongoose casts, generated subdocument ids remain required when read, and raw/lean values remain plain arrays. Inline `_id: false` is also respected instead of leaking Mongoose's inferred `_id: unknown`, and `DocumentArray` is preserved through nested TypeScript field overrides. Because a hydrated array property is now accurately a `DocumentArray`, replacing it with a native array by direct assignment is intentionally rejected; use in-place `splice(0, array.length, ...values)` or Mongoose `set('path', values)` when replacing its contents. This guarantee requires Mongoose 9.9.1 or newer.
- **Inline parameterized middleware no longer breaks controller inheritance.** Unannotated derived route and controller-middleware getters receive no contextual return type from TypeScript, so `[Middleware, params]` widens from a tuple to an array before override compatibility is checked; this previously raised `TS2416`/`TS2417` unless every entry used `as const` or the whole getter was annotated. The public middleware authoring type now accepts that inferred readonly array form as well as exact tuples, preserving codegen-friendly inferred route objects without per-entry assertions. Runtime normalization still requires exactly two elements, a middleware class first, and a parameter object second.
- **Reusable User auth statics now require only the schema fields they use.** Email lookup no longer requires password or token arrays, password login no longer requires verification/recovery arrays, and each token lookup requires only its own token path. Customized models can therefore reuse a supported auth operation without implementing unrelated flows, while each generic static still returns the caller's concrete document type and its project-added fields.
- **Schema-level Mongoose lean defaults now flow through reduced model authoring types.** `GetModelTypeLiteFromSchema<Schema, Options>` previously omitted Mongoose's `Schema` generic, so a runtime `schemaOptions` value of `lean: true` still made `find()`, `findOne()`, `findById()`, and find-and-modify operations appear to return hydrated documents. The helper now carries its effective literal schema options through a variance-neutral schema carrier: literal and object-form lean defaults return plain objects, while an explicit `{ lean: false }` returns hydrated documents. Complete class-derived models keep their precise schema/method/static surface and remain assignable to reduced `this` contexts. This guarantee requires Mongoose 9.9.1 or newer.
- **Object-form Mongoose timestamp options now produce the paths used at runtime.** Full and Lite model types previously treated every timestamp value other than the literal `false` as the default `{ createdAt, updatedAt }` pair. A model using `timestamps: { createdAt: true, updatedAt: false }` therefore exposed a nonexistent `updatedAt`, while custom timestamp names were absent from its inferred document. Timestamp objects now independently preserve, disable, or rename both paths; an omitted object key keeps its Mongoose default. Lite authoring types for models with non-default options must pass `typeof Model.schemaOptions` as their second argument.
- **Customized User auth statics remain callable with Mongoose 9.8.1.** Mongoose now reconstructs a typed `Model.schema` when the schema generic is left at its `any` default, which made the framework's structural `UserAuthModel` bridge invariant in every raw schema field. Additive and composed project User models therefore failed the `this` constraint on `getUserByEmailAndPassword`, token lookup, and related statics even though they preserve every auth field. The bridge now marks only its unused schema surface as `unknown`; query/update operations and each caller's concrete document return type remain precise, with no consumer casts. Its required auth-field value types are picked from the schema-inferred User document rather than declared separately, keeping `User.modelSchema` as the single source of truth.
- **Readonly model schemas now infer required-message fields and ordinary arrays correctly.** TypeScript's recommended `as const` spelling turns `required: [true, 'message']` and array definitions into readonly tuples, but Mongoose's required-path detector recognizes only their mutable equivalents; those paths therefore gained a false `| null | undefined` in both full and lite framework model types. The framework now removes readonly container/property modifiers at the inference boundary while preserving literal values, explicit `required: false`, and `default: undefined | null`. This is type-only: runtime schemas are unchanged, and arrays explicitly opted out of Mongoose's default `[]` remain nullable.
- **Route-type generation now accepts simple initialized `const` declarations before a literal routes return.** A route getter can read typed config such as `const { policy } = this.app.getConfig('rateLimiter')` and pass a policy into a literal route-level middleware tuple without losing its generated request types. Mutable declarations, control flow, computed route structures, and dynamically constructed middleware remain intentionally unanalyzable and are still skipped with a warning.
- **A controller that regresses to unanalyzable can no longer rot its generated types silently.** When a skipped controller still has a previously generated `.routes.gen.ts` beside it, `generatetypes` now emits an error-level message naming the stale file in addition to the routine skip warning. The file is left in place so consumer imports keep resolving while the controller is fixed.
- **Pagination query parameters now appear in OpenAPI.** The built-in `Pagination` middleware supplies an explicit dependency-free JSON Schema, so optional numeric `page` and `limit` parameters are emitted without an introspection warning.
- **A controller override keeps working after it moves into a route group.** Override matching now ignores parenthesized controller-folder segments only for its comparison key, so `(group)/Auth.ts` still replaces the framework's `Auth` controller at runtime and during AST codegen. Physical source paths, generated-file placement, and inheritance matching for models, configs, commands, and migrations are unchanged.

## [5.2.0] - 2026-07-20

### Added

- **Controller route groups.** A fully parenthesized folder below `controllers/` is now organizational only and does not contribute a URL segment: `controllers/(group)/Reports.ts` keeps the default `/reports` mount, while `controllers/(group)/admin/Settings.ts` mounts at `/admin/settings`. Runtime registration and AST route-type generation use the same prefix normalizer, generated files remain beside their controller sources, ordinary folders are unchanged, and a route collision created by grouping fails loudly at boot.

### Fixed

- **One unrepresentable request schema no longer aborts the entire OpenAPI export.** Zod schemas are exported from their input shape (`io: 'input'`), so transforms describe what clients send; unsupported constructs degrade to an unconstrained schema instead of throwing, and `z.coerce.date()` follows the framework HTTP convention of an RFC 3339 `date-time` string. Conversion failures from any validator driver are contained per schema with a contextual warning: body schemas receive the existing placeholder, query parameters are omitted, and every healthy route remains in the document. Genuine command failures still exit non-zero through the existing CLI failure path.
- **Application node:test setup can no longer race framework server bootstrap.** `ensureTestServerReady()` is now exported from `@adaptivestone/framework/tests/testHelpers.js`; it and the framework preload share one idempotent per-file startup promise, so sibling root-level `before()` hooks can explicitly await the initialized server without constructing it twice. The node-runner regression suite exercises the race, and testing guidance now covers hook placement plus common assertion and mocking migration traps. The documented coverage thresholds remain enforced by Node 24 with simultaneous `spec` and `lcov` reporters.

## [5.1.4] - 2026-07-19

### Added

- **Public Node cluster runner.** Consumers can import `runCluster` from `@adaptivestone/framework/cluster.js` to run a worker callback across a configurable number of processes. The narrow API exposes worker count, shutdown timeout, and a structured lifecycle-event hook; fixed internal safety policy provides delayed abnormal-exit recovery and crash-loop protection without turning the framework into a configurable process manager. SIGTERM/SIGINT are forwarded, stuck workers are force-terminated after the timeout, the callback runs only in workers, and importing the entry has no side effects. Clustering is optional—systemd, PM2, Kubernetes, and similar deployment supervisors should normally own replica count and restarts themselves. The framework's `prod` entry now uses this same implementation and no longer enables file watching implicitly.

### Documentation

- **Controller routing now documents the runtime rule precisely.** The default mount path is the controller-folder prefix plus the lowercased class name; the filename does not determine the URL and exporting one controller class from multiple files mounts it multiple times. Multi-word class names are not implicitly kebab-cased.
- **Typed rate-limit policies and stable validation assertions are documented.** Reusable limiter option objects can live under `config/rateLimiter.ts` `policy`, where generated config types catch misspelled names before the selected object is passed directly to `RateLimiter`. The testing guide now explains that application validation keys remain raw unless the application locale folder is explicitly enabled, so ordinary API tests should assert keys and status codes rather than translated prose.

## [5.1.3] - 2026-07-18

### Security

- **`logout` now revokes the session the client actually authenticated with.** `postLogout` re-extracted the bearer token from the `Authorization` header only, while the `GetUserByToken` middleware that authenticates every Auth route accepts the token from `req.body.token` first (a supported path) and falls back to the header. A client that authenticated with a **body** token and called `logout` with that same body token got a `200 Ok` while its session token was never `$pull`-ed — the 30-day token stayed valid, undetectably. Both call sites now resolve the presented token through one shared `GetUserByToken.resolveToken(req)` (body first, then `Authorization`, `'null'` treated as absent, `Bearer` prefix stripped, trimmed), so logout always revokes the exact session the request authenticated with — including the case where a request carries both a body and a header token (the body-authenticated session is the one revoked). Logout without any token still returns `200`. The middleware's behavior is unchanged.

- **Request validation no longer echoes an internal error message to the client.** The validation-phase catch in `src/controllers/index.ts` returned `400 { errors: err.message }` for **any** thrown error, not only a framework `ValidationError` — so an error raised inside a schema's `.transform`/`.test` (e.g. an async validator that hits the database), or the developer-facing "no `ValidatorDriver` matches this schema" message, rode verbatim into the `400` body. A repro leaked a Mongo connection string (`mongodb://admin:s3cret@…`) to an unauthenticated client. A framework `ValidationError` still maps to `400` with the same path-keyed `errors` response body as before; every other error now routes through the same error-handler registry as a handler throw (`app.httpServer.resolveError` — consumer-registered handlers and built-in `HttpError` mapping apply), falling back to a generic `500` with the "Platform error. Please check later or contact support" body, logged at `error`. **Behavior change:** a throwing `.transform`/`.test`, or a schema with no matching driver, now yields a `500` (or whatever the registry maps it to) instead of a `400` that echoed the internal message, and an `HttpError` thrown inside a validator maps to its own status — consistent with how it behaves when thrown from a handler.

- **`UserOld` legacy auth is hardened, and its deprecation is now audible.** The deprecated `UserOld` model — kept until v6 for consumers who haven't migrated — received three surgical changes. Its constructor deprecation notice is now a `process.emitWarning` with code `ASF_DEP_USEROLD` and an explicit security note (its legacy auth is known-weak; migrate to the `User` model), where it was a bare `console.warn`. The recovery- and verification-token lookups now include `until: { $gt: new Date() }`, so an expired token is rejected — previously an admitted TODO left a stale token valid forever. And the unknown-email login path now performs the same KDF burn as the `User` model (`burnPasswordVerify`), closing an account-enumeration timing oracle that had returned before doing any hashing work on an unknown email. Session-token behavior is unchanged, and only a consumer who deliberately kept authentication on `UserOld` across the v5 migration is affected. **Behavior change (UserOld consumers):** a recovery or verification token past its expiry is now rejected instead of continuing to work indefinitely.

### Changed

- **The development toolchain now uses stable TypeScript 7.0.2.** TypeScript 6 and the separate `@typescript/native-preview`/`tsgo` preview compiler have been replaced by the stable TypeScript 7 package, and all build and type-check scripts now use `tsc`. Codegen syntax tests now invoke the compiler CLI because TypeScript 7 no longer exposes the legacy `transpileModule`, `ModuleKind`, and `ScriptTarget` API from the package root. Runtime behavior and the framework's published API are unchanged.

### Fixed

- **Route-type codegen now accepts middleware tuples wrapped in TypeScript-only expressions such as `as const`.** A route-level tuple like `middleware: [[RateLimiter, options] as const]` is represented by OXC as a `TSAsExpression` around the tuple, but the extractor inspected middleware entries only as direct identifiers or array expressions. It therefore misclassified the otherwise-static route as using unanalyzable middleware and skipped its generated `*.routes.gen.ts` file. Middleware extraction now unwraps `as`, `satisfies`, non-null, and parenthesized expressions around the complete list, each entry, and the binding at the head of a tuple. The same handling applies to tuples in a controller's static middleware `Map`; genuinely dynamic middleware such as `buildMiddleware()` remains rejected.

- **The CLI now exits non-zero when a command fails.** A command that threw (including a migration whose `up()` rejected) was caught and logged, but the process still exited `0` — so a CI/deploy step running `node cli.ts migration/migrate` treated a failed migration as success and shipped against an un-migrated schema. The failure was swallowed at three layers: `BaseCli.run` caught and returned `undefined`, `Cli.run` discarded the result and returned `true`, and the entry script exited `0` unconditionally. Now `BaseCli.run` returns `false` on a thrown command (the error is still logged with its stack), `Cli.run` returns that result, and the entry exits `process.exit(result ? 0 : 1)`. **Behavior change:** a CLI command that fails (throws, or returns a falsy result — every shipped command returns an explicit boolean) now exits `1`. If your project has its own CLI entry that calls `cli.run()` without using the result, mirror the framework's entry (`process.exit(result ? 0 : 1)`) to get failure exit codes. In a multi-instance deploy, a `migrate` invocation that skips because another instance already holds the advisory lock now counts as **success** and exits `0` — another instance is running the migrations, so the skip is expected and is logged as a warning.

- **Controller routes with a mixed-case path segment below the first level were unreachable, and method-scoped middleware on a case-mismatched key was silently dropped.** The controller route-tree builder keyed static child segments by their original case, while the router's matcher (and `RouteRegistry`) look them up lower-cased. A first-level segment was healed by an incidental re-keying, but a nested route like `get: { '/user/Profile': handler }` produced a tree node the matcher could never reach — a `404` for both `/user/Profile` and `/user/profile`. The same drift meant a `static middleware` map key differing only in case from its route (e.g. `'POST/Login'` vs a `/login` route) attached its middleware (Auth, RateLimiter) to a phantom node — silently not running it — at any depth. The builder now keys segments through the same shared `RouteRegistry.ensureChildBySegment` the matcher uses (single source of truth; the drifted duplicate is removed), so mixed-case routes match case-insensitively at any depth and method-scoped middleware always attaches. A middleware key that points at a non-existent route now logs a warning at boot instead of failing silently. Runtime routing, `req.params` extraction, and the `405`-over-param-backtracking behavior are unchanged.

- **A non-string body `token` no longer crashes the request with a `500`.** `GetUserByToken` read `req.body.token` and called `.replace()` on it with no type check, and body parsing preserves a JSON number and keeps a repeated form field as an array — so a request carrying `{"token": 123}`, or `token` sent twice as a form field, threw `token.replace is not a function` → `TypeError` → the generic `500` sink, instead of being treated as an unauthenticated request. A non-string token is now treated as **absent**: the middleware falls through to the `Authorization` header (and `postLogout`, which shares the same `GetUserByToken.resolveToken`, treats it as no token and returns `200`). A string token behaves exactly as before.

- **Route-type codegen now emits the correct import form for named-export middleware.** The AST resolver classifies each middleware import as `default` or `named` (carrying its original name for an alias), but the emitter discarded that and always rendered a default import (`import type Mw from '…'`). A middleware exported as a **named** export, or a middleware class exported from the controller's own file, therefore produced a `.routes.gen.ts` that either failed to typecheck (`TS2613`: the module has no default export) or silently bound the middleware type to the file's _default_ export — a wrong type that surfaced later as a confusing `TS2339` in the handler. The `kind` and original name are now threaded through to emit (via a shared `MiddlewareImport` type), so named and aliased middleware render as `import type { Name } from '…'` / `import type { Orig as Local } from '…'`. Output for default-export middleware — every framework built-in — is byte-identical.

- **`Lock.waitForUnlock` no longer races the change stream into an eternal hang.** The change stream opens its server-side cursor lazily on the first `'change'` listener, and its logical start point is fixed only then — but the old code ran the `findOne` existence check _before_ attaching the listener, so a `releaseLock` that committed in that window was never observed: the waiter hung forever (or, with `timeoutMs`, surfaced a spurious timeout while the lock was already gone). The `'change'` listener is now attached first, and the code waits for mongoose's forwarded `resumeTokenChanged` signal (which fires only once the stream's start point is fixed) before the authoritative `findOne` re-check — closing the window. The public API is unchanged and no default timeout was added. **Edge note:** on a standalone MongoDB (change streams unsupported — never a working topology for this API), `waitForUnlock` on an absent lock now rejects with the stream error rather than accidentally resolving.

- **OpenAPI `operationId`s are now unique and controller-namespaced.** The generator emitted the bare handler name (`getList`) as the `operationId` with no uniqueness guard, so two controllers that both define `getList` — or one handler wired to multiple verbs/paths — produced duplicate ids, which OpenAPI 3.1 forbids: validators (Redocly, Spectral, swagger-cli) reject the document and client generators emit colliding function names. Each `operationId` is now namespaced by its controller (`${controllerName}_${methodName}`, the same derivation already used for `tags`) and de-duplicated against a document-wide set — a residual collision (the same handler on multiple verbs/paths) gets a deterministic verb suffix, then a numeric one. **Behavior change (consumer-visible output):** every emitted `operationId` changes (e.g. `getList` → `Users_getList`); regenerate and re-pin any client SDK or tooling that referenced the old ids.

- **A concurrent duplicate registration now returns the same `400` as the sequential existence check, not a `500` for the loser.** `postRegister` (`src/controllers/Auth.ts`) checks for an existing email/nickname and then calls `User.create`, with nothing guarding the window between the check and the insert — so two registrations racing on the same email both passed the checks and the second `create` threw a `MongoServerError` E11000 duplicate-key error, which is neither an `HttpError` nor a Mongoose `ValidationError` and so fell through to the generic `500` sink. A narrow catch around `User.create` now maps E11000 on the `email` unique index to the same `400 email.registered`, and on the `name.nick` index to `400 auth.nicknameExists`, that the pre-insert checks return. A duplicate-key error on any other index is rethrown (an honest `500`); non-duplicate errors propagate unchanged.

- **A non-positive cache TTL now means "don't cache" on every driver, instead of being cached forever in memory.** `Cache.getSetValue` short-circuited only an exact `storeTime === 0`, and `MemoryDriver.set` stored the entry unconditionally while arming its expiry timer only when `ttlSeconds > 0` — so a computed **negative** TTL (e.g. `Math.floor((expiresAt - Date.now()) / 1000)` once the source is already expired) wrote a timer-less, never-expiring entry, and the default memory driver served that stale value forever while Redis (which rejects `EX <= 0`) degraded to no-cache. The short-circuit is now `storeTime <= 0` and `MemoryDriver.set` early-returns on `ttlSeconds <= 0`, so the two drivers agree: a non-positive TTL is not stored. This is strictly a fix — the old memory-driver behavior was never intended (the `=== 0` guard existed precisely so a `0` could not write a never-expiring entry, and a negative value slipped past it) — but the **semantics changed**: a computed non-positive TTL now recomputes every call instead of being served from a permanent in-memory entry.

- **A config that exists only as an env-specific file no longer crashes boot with a cryptic `Cannot find package 'undefined'`.** A config present only as `config/foo.production.ts` with no base `config/foo.ts` left its resolved `default` path undefined, so `loadConfig` built `paths = [undefined]` and `import(undefined)` rejected with `ERR_MODULE_NOT_FOUND` — even when `NODE_ENV` matched the env file. Now, when `NODE_ENV` matches, the env file loads as the config; when it doesn't match, the config behaves exactly like an unknown config name (`getConfig` → warn + `{}`); and boot logs a clear diagnostic naming the config, its env segments, and the missing base file. A config that has a base file is unchanged — an env file still overrides the base.

- **A project checked out under a path containing a space (or on Windows) no longer breaks boot.** `src/folderConfig.ts` and `app.frameworkFolder` (`src/server.ts`) derived a filesystem path from `new URL('.', import.meta.url).pathname`, which leaves percent-encoding in place (a space stays `%20`) and yields `/C:/…` on Windows — so `folderConfig` fed `%20` paths into `fs.readdir` and boot failed with a misleading foldersConfig error. Both now use `fileURLToPath`, like the rest of the codebase.

- **Migrations organized into subfolders now apply in the correct order, and a non-conforming filename refuses to run instead of silently mis-sorting.** The pending-migration sort keyed on `Number(file.split('_')[0])`, but discovery is recursive and yields folder-relative paths, so a subfolder migration like `2024/1699…_x.ts` produced `NaN` and the `NaN` comparator applied migrations in an arbitrary order (`3000_a` could run before `1000_b`). The sort now uses the validated numeric timestamp prefix of the **basename** (directory segments stripped), with ties broken deterministically by full path. A pending migration whose basename doesn't match `<digits>_…` makes `migration/migrate` log an error naming the offending file(s) and return `false` (CLI exit 1) **before** running anything. **Behavior change:** a non-conforming pending migration filename now refuses to run instead of being mis-sorted.

- **A middleware rejection that arrives after the chain already advanced is now logged instead of silently dropped.** `ExpressAdapter`'s one-shot `settle()` returns silently once the middleware chain has resolved, so a middleware that calls `next()` and then awaits a call that later rejects (`next(); await audit.log(req);`) had its rejection consumed with no `500`, no log, and no `unhandledRejection` — the error vanished without a trace. `settle()` now logs such a late rejection at `logger.error` with the middleware class name and its stack. Observability only — responses are unchanged, and a benign double-`next()` stays silent.

- **A handler on a schema-less route that reads `req.appInfo.request`/`.query` no longer crashes with a logged `500`.** Both fields are typed as non-optional `Record<string, unknown>`, but `PrepareAppInfo` seeded only `{ app }` and the real assignments were gated on schema presence — so on a route with no `request:`/`query:` schema, a handler reading `req.appInfo.query.page` type-checked cleanly yet threw `TypeError` at runtime, which the handler wrapper caught and logged as a `500` "Platform error". `PrepareAppInfo` now seeds both fields to `{}`; a route that declares a schema is unchanged (the validated values still overwrite the defaults). **Behavior change:** such a handler now runs — each absent key reads as `undefined` — instead of `500`ing.

- **Controller load order is now a contractual, consistent sort rather than a coincidence of V8's sort internals.** The index-first comparator returned `-1` when `a` was an index file and `0` otherwise — it never returned `1`, so `compare(index, nonIndex)` was `-1` while `compare(nonIndex, index)` was `0`, violating ECMA-262's antisymmetry requirement. Index-first registration (and root `index` before a nested `index`) therefore held only by sort luck, and a V8 sort-strategy change or a longer controller list could have loaded a nested controller before a root index one, shifting middleware accumulation at boot. A new `compareControllerLoadOrder` is antisymmetric and consistent — index files before others, a shallower index before a deeper one — and separator-agnostic (works with `\` paths). Registration order for existing apps is unchanged.

- **Route-type codegen no longer truncates non-identifier path-param names, and a literal `*/` in a route path no longer breaks the generated file.** (a) `parsePathParams` matched only `:([a-zA-Z_][a-zA-Z0-9_]*)`, while the runtime router takes the whole segment after `:` — so `'/order/:order-id'` emitted `params: { order: string }` even though the runtime populates `req.params['order-id']`, and `:1st` was dropped entirely; codegen now captures the full segment and quotes any key that isn't a valid identifier (`'order-id': string`). (b) A literal `*/` in a route path (a legal static segment — only a _leading_ `*` is a splat) terminated the generated file's JSDoc comment and broke parsing; the path is now escaped where it's rendered into the comment. Output for normal routes is byte-identical.

- **The OpenAPI generator no longer emits duplicate query parameters.** `buildQueryParameters` concatenated the route's own query schema with every middleware's introspectable `relatedQueryParameters` and pushed one parameter per property with no dedup — so a route query key that overlapped a middleware-declared one (e.g. `limit` on both) produced two `{ name: 'limit', in: 'query' }` entries, which OpenAPI 3.1 forbids and validators (Redocly, Spectral, swagger-cli) reject. Parameters are now deduplicated by `(name, in)`, with the route's own schema taking precedence over middleware contributions. A document that had no collision is byte-identical.

- **A config or model name containing a quote or backslash no longer breaks the generated `genTypes.d.ts`.** Config names, model names, and model paths were interpolated into single-quoted TypeScript string literals with no escaping, while the `sq()` escaper lived only in `emit.ts` — so a name that is legal on disk but contains `'` or `\` (e.g. `config/user's.ts`) produced an unterminated string literal that broke the whole project's typecheck. Every interpolation site now escapes through the shared `sq()`; output for benign names is byte-identical.

## [5.1.2] - 2026-07-05

### Fixed

- **Route-type codegen emitted an empty middleware chain for sibling param routes with different names.** When two routes on the same controller sat at the same position in the route tree but used param segments with **different** names (e.g. `PUT /:slug` and `POST /:event`), the generated `*.routes.gen.ts` gave the sibling whose param name was _not_ registered first an empty `UnionAppInfoProvides<readonly []>` — dropping `req.appInfo.user` (and every other middleware-provided field) from its request type, even though that route runs the controller's full middleware chain at runtime. Root cause: the router keeps a single param child per tree node, so same-depth param siblings collapse onto one node named after the first-registered segment (`:slug`); `flatten()` then reconstructs every sibling's path with that name, while codegen looked each route's chain up by its own **source** path (`:event`) and missed. The middleware-chain lookup is now param-name-insensitive (segment names never affect which node a path resolves to), so all siblings resolve their real chain. **Types-only fix — runtime routing, `req.params` extraction, and middleware execution are unchanged** (they were already correct; only the generated types were wrong).

## [5.1.1] - 2026-07-05

### Security

- **Mongoose validation safety net no longer echoes submitted input.** The safety net (added in 5.1.0) mapped an escaped Mongoose `ValidationError` to `400 { errors: { <path>: message } }` using the **raw** Mongoose message. Those default templates interpolate the rejected value (``Path `title` (`<the whole 300-char submission>`) is longer than …``, `Cast to Number failed for value "<PII>" …`), so the offending input — a phone number, a password pasted into the wrong field, any oversized string — rode into both the `400` response body and the `warn`-level log (and thus Sentry). Each per-path message is now **rebuilt from the validation `kind` + the schema constraint only** (`maxlength: 255` → "Must be at most 255 characters", a `Number` cast failure → "Must be a number", an `enum` violation → "Must be one of: …"), and the submitted value is never included, under any kind. The `warn`-level log line for a safety-net-handled error is sanitized the same way — the logged error is rebuilt with those kind-based messages and a fresh, input-free stack — while an error that stays a **500** (internal/renamed paths, or no registry match) still logs the original in full, since that branch is a server-side defect the developer needs complete detail on. This matches the `YupDriver`, which already strips `value`/`originalValue` from route-validation errors. Messages are plain English, not i18n (the route validator owns user-facing wording; this is a last-resort fallback for a route schema that failed to mirror a model constraint). **Trade-off:** a model-defined _custom_ message (`maxlength: [50, 'Name too long']`) is indistinguishable from a templated default that embedded the value, so **all** messages are rebuilt generically — a custom message set on the model is not passed through the safety net. Set user-facing wording on the route `request:`/`query:` schema instead. The `400`/`500` split, the "client actually sent this field" gate, the log levels, and the `{ errors: { path } }` response shape are unchanged.

## [5.1.0] - 2026-07-05

### Added

- **OpenAPI 3.1 generator.** New `openapi` CLI command (`node src/cli.ts openapi [--output <file>]`) emits an OpenAPI 3.1 document from your controllers — paths, path/query parameters, request bodies (single schema or content-type map), security schemes, and tags — all derived from the route definitions you already write. Runs cold: loads controllers without opening a database/network connection or binding a port, so it's safe in CI. See the OpenAPI documentation chapter.
- **Vendor-neutral JSON Schema export on the validator driver seam.** `ValidatorDriver.toJsonSchema` is now implemented (and may return a `Promise`): Zod via native `z.toJSONSchema`, Yup via `.describe()`, ArkType (or any schema exposing a `.toJsonSchema()` method) via its native output. Validators with no introspection (`defineSchema`, custom `~standard` functions) degrade to a placeholder schema. The seam is reusable beyond OpenAPI (e.g. a future MCP surface).
- **`AbstractMiddleware.usedAuthParameters` is now a `static` getter** — the OpenAPI generator reads it off the class to build `components.securitySchemes` with zero instantiation. The instance form is kept for back-compat (removed in v6). `GetUserByToken` declares its `Authorization` header + bearer schemes, so routes behind it are documented as secured automatically.
- Route `description` now surfaces as the OpenAPI operation `summary`, and the controller class name becomes the operation's `tags`. (Internal: `HandlerEntry.meta` gained `description` / `controllerClass`; generated `.routes.gen.ts` output is byte-for-byte unchanged.)
- **Project boot hook (`bootHttp`).** Pass a `bootHttp` function (type `BootHttpHook`) to the `Server` constructor; it's called with the live `app` during `startServer` — after controllers register, before the adapter mounts — as the blessed place for app-wide HTTP wiring that doesn't fit a controller (ad-hoc routes via `app.httpServer.routeRegistry.registerRoute(...)`, Express-level middleware, boot setup). Wired explicitly rather than discovered from a folder (the framework's folders are all owned — config/ merges its files, controllers/ auto-loads its files). HTTP-specific by design (it needs `app.httpServer`, which only exists once the server boots; CLI/worker processes don't run it). Complements the existing `callbackBefore404` (which runs after the mount).
- **`routes` CLI command.** `node src/cli.ts routes` (or `npm run routes`) prints the project's route tree — every mounted method, full path, path/splat parameters, and the accumulated middleware chain per route — by walking the same `RouteRegistry` the server logs at boot. Read-only and boot-based: no database, no port (mirrors the `openapi` command).
- **Runner-agnostic test setup.** The test lifecycle moved into plain async functions (`tests/setupFramework` — `startTestMongo`/`stopTestMongo`, `startTestServer`/`stopTestServer`, `setTestRedisNamespace`/`clearTestRedisNamespace`) with no test-runner import. `tests/setupVitest` + `tests/globalSetupVitest` are now thin wrappers, and a new `tests/setupNodeTest` lets consumers run framework-backed tests under Node's built-in `node:test` (vitest stays an optional peer). The run-once in-memory Mongo is wired through node:test's `--test-global-setup` hook (Node ≥ 24) — the analog of vitest's `globalSetup`. See the testing docs.
- **Cache drivers — `@redis/client` is now optional.** The cache is built on a small `CacheDriver` interface with two first-party drivers: a per-process `MemoryDriver` (new default — needs no external service) and a `RedisDriver` that lazy-imports `@redis/client` only when selected. Choose via `config/cache.ts` (`{ driver: 'memory' | 'redis' }`, or `CACHE_DRIVER` env). A `CacheDriver` instance can be injected directly for a custom backend. The orchestration you rely on — namespacing, in-flight request dedup, JSON/bigint (de)serialization, and fail-soft degradation — is unchanged.
- **Zero-TTL means "don't cache" (issue #10).** `cache.getSetValue(key, fn, 0)` now skips the cache entirely and recomputes every call, instead of writing a never-expiring entry.
- **`getAppInstance()` helper.** `helpers/appInstance` now exports a throwing getter alongside the raw `appInstance` binding: it returns the app singleton, or throws a guided error ("construct the Server first"; tests can use `setAppInstance()`/`resetAppInstance()`) when nothing is set. Prefer it in code that may run before the `Server` is constructed (module scope, lazy imports, external modules) — reading the raw binding there fails later with an opaque `TypeError: cannot read properties of undefined` that gives no hint at the cause.
- **Duplicate-framework-copy diagnostic in the model loader.** When npm fails to dedupe and a model class extends `BaseModel` from a _different_ installed copy of `@adaptivestone/framework`, `instanceof BaseModel` is false, so the loader used to silently misroute the class into the legacy (`AbstractModel`) branch — surfacing only as a confusing downstream failure. Boot now recognizes the shape (BaseModel's static `initialize` + `modelSchema` surface without the `instanceof`, via the new `isBaseModelSubclassShape` export) and fails with an error naming the model, the cause (duplicate/undeduped install), and the fix (`npm ls @adaptivestone/framework`, then dedupe). Genuinely legacy models still route to the legacy branch unchanged.
- **Error-handler registry + typed HTTP errors.** Throw `NotFoundError` / `new HttpError(status, message, body?)` (from `services/http/httpErrors.js`) inside a route handler to produce that status (built-in mapper, logged `verbose`), or map error classes you don't own via `app.httpServer.registerErrorHandler(ErrorClass, handler, { logLevel? })` (returns an unregister function) — e.g. from the `bootHttp` hook. Consumer handlers are checked before built-ins; a handler returning `null` passes to the next entry; unmatched errors keep the 500. The Mongoose validation safety net is now a built-in registry entry (semantics unchanged).

### Changed

- **Mongoose validation safety net — some controller 500s are now actionable 400s.** When a route handler throws a Mongoose `ValidationError` from `save()` (e.g. a model `maxLength` the route `request:`/`query:` schema didn't mirror), the wrapped handler no longer always returns a blanket `500`. If **every** failing model path is a field the client actually sent (a key of the validated `req.appInfo.request` ∪ `req.appInfo.query`, excluding the framework-injected `contentType`), it now returns `400 { errors: { <path>: message } }` with the Mongoose messages — the same shape as route-level validation — and logs a `warn` (the route schema is missing a constraint you should mirror). If **any** failing path is renamed or internal (not sent by the client), the response stays a `500` logged as `error`, so a non-public field name never leaks and a server-side bug is never misattributed to the client. **Behavior change:** a request that previously got a `500` for this specific case now gets a `400`. Mirroring model constraints in the route schema remains the recommended practice; this is a fallback, not a contract.
- **`@redis/client` moved from a required dependency to an optional peer dependency.** Both consumers of it — the cache and the `RateLimiter` redis driver — now load it lazily (via dynamic `import()`), so a project that doesn't use the redis driver for either never pulls the package into its import graph and can run without it installed. **Behavior change:** the **default cache backend is now in-memory** (per-process), where it was previously redis-backed. Single-node apps and local development need no change; **multi-node deployments that rely on a shared cache must set `config/cache.ts` `driver: 'redis'` (or `CACHE_DRIVER=redis`) and install `@redis/client`.** The default `RateLimiter` driver is unchanged (`mongo`); its `redis` driver still works and now lazy-loads the client. The cache key `namespace` stays in `config/redis.ts` (shared with the rate limiter).

### Notes

- Response bodies are not yet schema-documented — operations carry generic `200`/`400`/`401`/`404` responses without body schemas. A declared `response:` route field is planned.

## [5.0.1] - 2026-06-20

### Changed

- Widen the optional peer dependency range for `@adaptivestone/framework-module-email` to `^1.0.0 || ^2.0.0`. Email module v2 no longer bundles Pug — template engines are opt-in and registered by the consumer via `Mail.registerTemplateEngine` — so the framework now accepts both the v1 and v2 lines. The dependency remains optional; projects that don't send email are unaffected. See the [email module changelog](https://github.com/adaptivestone/framework-module-email/blob/main/CHANGELOG.md) for v2 migration notes.

## [5.0.0] - 2026-06-19

First stable release of the **v5** series — a major rewrite. v5 is TypeScript-first and ESM-only, replaces Express's hidden router with a framework-owned tree-based router, makes validation validator-agnostic via [Standard Schema](https://standardschema.dev/), and hardens auth and boot.

This section is an upgrade-oriented summary. The granular per-change notes (every `[NEW]` / `[FIX]` / `[BREAKING]`) live in the `5.0.0-rc.1` … `5.0.0-rc.9` entries below; nothing changed in behavior between rc.9 and this release.

### Highlights

- **Full TypeScript support, including Mongoose models.** New `BaseModel` statics-based model type; per-controller route/handler type generation (`npm run gen` → `<File>.routes.gen.ts` + `genTypes.d.ts`) so handler signatures, `req.appInfo`, `params`, and `query` are typed from the real resolved middleware chain. Typed `getConfig` / `getModel`.
- **Tree-based router.** A framework-owned `RouteRegistry` replaces Express's internal router: structural specificity (static > param > splat), per-segment URL decoding, `405` + `Allow`, `400` on malformed paths, HEAD→GET fallback, and a boot-time route-tree log. Walkable by codegen / future emitters.
- **Standard Schema validation.** Yup ≥1.7, Zod, Valibot, and ArkType work out of the box; pluggable `ValidatorDriver` + `ValidateService.register()`; framework-owned `ValidationError` with structured `.issues`.
- **Security hardening.** Random, SHA-256-hashed session / recovery / verification tokens with enforced expiry; per-user-salt versioned scrypt password scheme; standard security headers on by default; account-enumeration oracles closed; credentials no longer written to logs.
- **Robust lifecycle.** Graceful shutdown on `SIGTERM`/`SIGINT` (drains in-flight requests, tears down mongo/redis/logger); fail-fast boot (Mongo and `AUTH_SALT` required); crash-loop protection for clustered workers.
- **Runtime.** ESM-only, Node ≥ 24, runs `.ts` sources natively with no build step. New helpers/models: `AppInstance`, `Lock`, `i18nService`, `IpDetector`, and test helpers (`getTestServerURL`, `serverInstance`).

### Breaking changes (v4 → v5)

Read the `5.0.0-rc.1` entry below for the full text and migration notes; the condensed list:

- **Runtime & deps:** Node ≥ 24, ESM-only (no CommonJS); Express 5, Mongoose 9, Vitest 4, i18next 24, `@redis/client` v6 (RESP3 default). Jest support and `minimist` CLI parsing removed.
- **Validation:** Yup is now an **optional peer dependency** (validator-agnostic Standard Schema). Legacy `{validate, cast}` validators, internal driver classes, and Yup `req:` context in `.test()`/`.when()` removed; `ValidateService` surface trimmed; `relatedRequest/QueryParameters` default to `null`.
- **Routing:** path syntax narrowed to literals, `:name`, and `{*name}` splats — Express 5 optional params (`{:name}`) and inline regex are unsupported; replace bare `_` route params with `*splat`. Route-type codegen requires statically analyzable controllers. OpenAPI/documentation generation removed (returns later with per-vendor `toJsonSchema`).
- **Models & auth:** all models must extend `BaseModel`. `AUTH_SALT` is required (no default) and Mongo is required at boot. Default auth response changed to `{ data: { token, user } }`. On upgrade, **all existing sessions and recovery/verification links are invalidated** (token hardening); passwords migrate silently on next login. `POST /auth/send-recovery-email` and `/auth/send-verification` now return a uniform `200` (no account-existence oracle) — update any frontend that branched on the old `400`. `RateLimiter` now requires `IpDetector` earlier in the chain.
- **Removed / moved:** the email module moved to `@adaptivestone/framework-module-email`; `staticFiles` middleware, `VIEWS` folders, and `nodemailer-sendmail-transport` removed. The package `exports` map is scoped to the public surface — internal subpaths are no longer importable (see "Public API & stability" in the README).

## [5.0.0-rc.9] - 2026-06-15

- **[FIX]** Regression in rc.8: a model whose `modelSchema` reuses a pre-built mongoose `Schema` instance as a (sub-)document definition (`field: SubSchema` or `[SubSchema]` — a standard Mongoose pattern) failed to type-check at every `findOne(...)` call site with `TS2615` ("circularly references itself in mapped type"). The rc.8 marker-scan (`HasTsOverride`) recursed over `keyof Schema`, and a `Schema` instance isn't a constructor, so it wasn't treated as a leaf — the scan descended into the instance's self-referential internals (`childSchemas`, `options`, `session`, …). `IsLeafFieldDef` now treats a `Schema` instance as a leaf (it can carry no `__tsType` marker anyway), so the scan stops there. Type-only; a `tsc`-gate fixture pins it.

## [5.0.0-rc.8] - 2026-06-15

- **[FIX]** Instance methods are now callable on the hydrated document without `this`-binding casts. A method whose body needs a narrower shape can declare an explicit `this: <bridge>` (a populated ref, a non-null plugin-reshaped field, reassignable sibling methods); that bridge was carried verbatim onto the document type, so a direct `doc.method(...)` call failed the this-context check (`TS2684`) — the framework-computed hydrated doc is deliberately not assignable to the narrower bridge — and every call site needed a `(schema.methods.x as …).call(doc, …)` cast. The caller-facing projection now strips the authored `this` (a method accessed on its own document always has the right `this` at runtime), while method bodies stay type-checked against their declared `this`. Purely a type change, no runtime impact; a `tsc`-gate test pins it.

- **[FIX]** A virtual now resolves to its getter's return type on the document (e.g. `doc.fullName` is `string`) instead of the leaked raw definition (`string & { get(): string; options: … }`). The virtuals slot fed to Mongoose's inner document type was the raw `{ get, set, options }` object; it is now the resolved `VirtualType<…>`, matching the override slot. Type-only.

- **[FIX]** `createdAt` / `updatedAt` are now typed as a non-null `Date` on the hydrated document instead of `Date | null | undefined`. Mongoose always sets the timestamps, so the nullable type only forced a needless guard at every read. Type-only change.

- **[FIX]** Cleaner `TsTypeOverride` typing (rc.7 feature). The override mapping no longer recurses into built-in instances (`ObjectId` refs, `Date`, `Map`) — they showed as `ApplyTsOverrides<ObjectId, …>` in hovers though the recursion was a no-op — and a marker-free schema (the common case) now skips the mapping entirely, so its document type is the plain Mongoose inference with no wrapper in hovers and no extra compile work. Type-only; no change to which types resolve, only how cleanly.

## [5.0.0-rc.7] - 2026-06-15

- **[NEW]** Per-field compile-time type overrides for plugin-reshaped fields. A schema field intersected with the new `TsTypeOverride<T>` marker is typed as `T` on `getModel(...).findOne()` results and method `this`, instead of the type Mongoose infers from `type:` — so a field a runtime plugin reshapes (`mongoose-intl`, encrypted fields, custom getters) keeps its static and runtime types in sync, removing the casts that previously bridged the gap. The marker is a phantom (`__tsType`, never set at runtime); applied by a deep mapped type (`ApplyTsOverrides`) that recurses into nested objects and subdocument arrays. Opt-in and a strict **no-op** for any field without the marker, so existing models are unchanged.

## [5.0.0-rc.6] - 2026-06-14

- **[FIX]** The `User` auth helpers are now reusable on a **customized** `User` model without `this`-binding casts. The statics (`getUserByEmailAndPassword`, `getUserBy{Token,Email,VerificationToken,PasswordRecoveryToken}`) and instance methods (`generateToken`, `getPublic`, `send{Verification,PasswordRecovery}Email`) were typed against the framework's own schema (`this: UserModelLite`), so on a project model with a different shape every call site hit `TS2684` and needed a cast. They're now typed against small structural contracts (`UserAuthDoc` / `UserAuthInstance` / `UserAuthModel`, all newly exported) describing only the fields each helper touches — the framework's `User` and a project's replacement both satisfy them, and return types stay precise. This makes the supported customization paths cast-free: `extends User` to **add** fields, or compose (`extends BaseModel` + spread `User.modelStatics` / `modelInstanceMethods`) to **reshape** them (an i18n `name`, a singular `role`, …) — a field-type _replacement_ can't go through `extends` (static-getter covariance, `TS2417`). Both paths are documented on the `User` class. A `tsc`-gate test pins them.

- **[FIX]** Config-type codegen no longer drops env-only keys. A config value read straight from the environment with no default (`saltSecret: process.env.AUTH_SALT`) is `undefined` at gen time, so the value-based pass omitted it from `getConfig('…')`'s type and every read needed an `as` cast. Codegen now reads the config **source** (via `oxc-parser`, no value import) and types a bare `process.env.X` as `string | undefined` (and `process.env.X!` as `string`) — from the source, so the result is the same whether or not the var happened to be set during codegen (deterministic output, no `--check` drift). Keys without an env read (literals, `process.env.X || default`) are still typed from their value as before. Secrets are never serialized (types only). Nested keys and `NODE_ENV`-specific config files are handled.

## [5.0.0-rc.5] - 2026-06-14

- **[FIX]** Route-type codegen extends the rc.4 untyped-`.js` degradation to middleware in the `appInfo` provides chain. A controller guarded by an untyped `.js` middleware (no sibling `.d.ts`) produced a gen file that did `import type Mw from './Mw.js'` to build its `UnionAppInfoProvides<…>` chain — a `TS7016` in a strict consumer build with no `allowJs`. Such a middleware is now dropped from both the import and the chain (it contributes nothing to `appInfo`) instead of breaking the typecheck. Typed middleware — `.ts`, `.js` with a sibling `.d.ts`, or the framework's own (bare specifiers ship declarations) — keep their precise `appInfo` contributions. Same incremental `.js` → `.ts` migration goal as rc.4, now covering middleware as well as controllers.

## [5.0.0-rc.4] - 2026-06-14

- **[FIX]** Route-type codegen no longer emits an untyped self-import for `.js` controllers. A schema-bearing controller still written in JavaScript with no sibling `.d.ts` produced a gen file that did `import type Ctrl from './Ctrl.js'`, which fails with `TS7016` ("could not find a declaration file") in a `strict` consumer build without `allowJs` — turning `rc.3`'s now-succeeding `npm run gen` into a red typecheck. Such controllers now degrade gracefully: the gen file skips the self-import and their inline request/query schemas fall back to the base `Record<string, unknown>`. `.ts` controllers (and `.js` with a sibling `.d.ts`) keep precise `InferOutput` types. Unblocks incremental `.js` → `.ts` migration.

## [5.0.0-rc.3] - 2026-06-13

- **[CHANGE]** Route-type codegen now skips controllers it can't statically analyze instead of aborting the whole run. A controller whose `routes` / `middleware` / `getHttpPath` uses a loop, conditional, computed value, or `super` (e.g. one that extends another controller and merges `super.routes`) is skipped with a warning; types are still generated for every other controller, and the skipped one works at runtime (only its generated request types are omitted). Previously a single such controller failed `npm run gen` for the entire project.

## [5.0.0-rc.2] - 2026-06-13

Patch over `rc.1`, fixing a regression for consumers that extend the framework.

- **[FIX]** Restored `./config/*` to the package `exports` map (it was dropped in `rc.1`). Extending a framework default config — `import http from '@adaptivestone/framework/config/http.js'`, then re-exporting an edited copy from your own `src/config/http.ts` — threw `ERR_PACKAGE_PATH_NOT_EXPORTED` and broke app boot. `config/*` is the intended Tier-2 extension surface and is importable again.

## [5.0.0-rc.1] - 2026-06-13

This is a big release that contains a lot of new features and breaking changes. Main feature of that release is full TypeScript support including mongoose models.

### New Features

- **[NEW]** Full TypeScript support, including Mongoose models.
- **[NEW]** New model type: `BaseModel`, simplifying work with TypeScript and based on statics.
- **[NEW]** `AppInstance` helper to access the app instance from anywhere without passing it.
- **[NEW]** `GenerateTypes` command added.
- **[NEW]** `Lock` model for working with locks via MongoDB.
- **[NEW]** `FrameworkFolder` folder added to the app for module usage.
- **[NEW]** Ability to skip Mongo model initialization in CLI environments.
- **[NEW]** Mongo connections in CLI now have unique names, including the command name.
- **[NEW]** Graceful shutdown on `SIGTERM`/`SIGINT`. `Server.startServer()` now installs signal handlers (once per process, skipped under vitest) that stop accepting connections, drain in-flight requests (`httpServer.shutdown()` awaits `close()` and drops idle keep-alive sockets), then tear down mongo/redis/logger via the `shutdown` event — with a single 10s force-exit safety net (the only force-exit timer; the previous per-`shutdown`-event 5s timer in the `Server` constructor is removed). A second `Ctrl-C` falls through to Node's default immediate termination.
- **[NEW]** `GenerateRandomBytes` command added.
- **[NEW]** `IpDetector` middleware for detecting proxies and `X-Forwarded-For` headers.
- **[NEW]** Test helpers getTestServerURL and serverInstance.
- **[NEW]** Rate limiter middleware - add consumeResult function to allow user middleware as a regular rate limiter
- **[NEW]** Ip detector middleware - add getIpAdressFromIncomingMessage function to allow user middleware as a detector of id adresses without middleware
- **[NEW]** Introduce i18nService (ability to user i18n not only inside middleware)
- **[NEW]** [Standard Schema](https://standardschema.dev/) validation. Yup ≥1.7, Zod, Valibot, ArkType supported.
- **[NEW]** Pluggable `ValidatorDriver` + `ValidateService.register(driver)` for custom validators.
- **[NEW]** `StandardSchemaV1.InferOutput<typeof schema>` for compile-time handler types.
- **[NEW]** Framework-owned `ValidationError` with structured `.issues`. Wire-compatible.
- **[NEW]** Tree-based `RouteRegistry` replaces Express's hidden router internally. Lives on `app.httpServer.routeRegistry`. One global tree, walkable by codegen / OpenAPI / MCP emitters. The Express adapter mounts once (`app.express.use(adapter)`); path matching, parameter extraction, method dispatch, and middleware ordering all live in framework code now. 405 with `Allow` header, 400 on malformed paths, HEAD → GET fallback. Per-segment URL decoding (Spring's `PathPatternParser` model).
- **[NEW]** `app.controllerManager.registerController(ControllerClass, prefix?)` for explicit/programmatic controller registration. Auto-loading uses the same entry point internally. Register late via `Server.startServer`'s `callbackBefore404` hook so routes mount before the 404 handler.
- **[NEW]** Per-controller route type generation: `npm run gen` (alias for `npm run cli generatetypes`) emits `<File>.routes.gen.ts` next to each controller plus `genTypes.d.ts` at the project root. Handler signatures use `import type { PostLoginRequest } from './Auth.routes.gen.ts'` instead of hand-written `req: FrameworkRequest & { appInfo: { request: { ... } } }` intersections. Codegen walks `RouteRegistry.flatten()` so resolved middleware chains exactly match what the runtime executes (no parallel matcher). Gen files are gitignored — recommend `**/*.routes.gen.ts` in your `.gitignore` and `npm run gen && tsc --noEmit` in your `check:types` script.
- **[NEW]** Type contracts in `services/http/types`: `BaseRequestContext`, `BaseAppInfo`, `AppInfoExtensions` (module-augmentation point for app-wide globals), `ProvidesOf<T>`, `UnionAppInfoProvides<MWs>`. Codegen output composes these into per-handler `<MethodName>Request` aliases.
- **[NEW]** `static get provides()` convention on middlewares — declares what the middleware adds to `req.appInfo` (e.g., `GetUserByToken.provides` returns `{ user?: InstanceType<TUser> }`). Codegen reads this; runtime ignores it. Type-only phantom.
- **[NEW]** Boot-time route tree log at `verbose` log level. After all controllers register, the framework prints the full route registry: path structure, per-node attached middlewares (with inherited chain marked separately as `pmw:`), per-method handlers with their absolute path, schema flags (`[body]` / `[query]`), and route-level middleware (`[mw: ...]`). HTTP verbs are color-coded (blue GET, green POST, yellow PUT/PATCH, red DELETE, gray OPTIONS); `:param` and `*splat` segments stand out in magenta. ANSI codes are emitted unconditionally — looks right in TTY consoles, raw codes appear in file/Sentry transports for the one-time boot output.
- **[NEW]** `Server#getLogger()` registers a `shutdown` listener that drains the winston logger (`logger.close()`). Fixes 5s exit stall in CLI commands (`generatetypes`, etc.) caused by winston transport sockets keeping the event loop alive past the shutdown signal. The force-exit safety timer (zombie-prevention) now lives in the graceful-shutdown signal handler — see the SIGTERM/SIGINT entry above.
- **[NEW]** Boot-time warnings on misconfigured routes / middleware Maps. Framework now logs at `warn` level when it sees: unknown verb in the `routes` getter (anything other than `get/post/put/patch/delete/head/options`), a route object missing a callable `handler` field, a non-string key in the middleware `Map`, or an unknown method prefix on a `Map` key (e.g., a typo like `'PATC/login'`). Previously these silently produced 404s at request time.
- **[NEW]** Codegen emits typed `params` for route path segments. `:name` segments and `{*name}` splats are extracted from the path string and emitted as `& { params: { name: string } }` on the generated `<Method>Request` alias. Splats capture multiple segments joined with `/` — typed as `string` (not `string[]`), matching the matcher's behavior. Removes the need for hand-rolled `& { params: { id: string } }` intersections on every handler with a `:param` route.
- **[NEW]** Codegen emits `appInfo.query: StandardSchemaV1.InferOutput<...>` from route-level `query:` schemas. Mirrors how `request:` schemas are already handled — declares it on the route, handlers read typed `req.appInfo.query.X`.
- **[NEW]** Codegen deduplicates identical union branches when one handler serves multiple routes with the same resolved chain + path params + schemas. Prevents `Foo = (X & {...}) | (X & {...})` output in `.routes.gen.ts`.
- **[NEW]** `Pagination` middleware declares `static get provides()` returning `PaginationMiddlewareAppInfo['appInfo']`. Routes with `Pagination` in their chain get `req.appInfo.pagination: { page, limit, skip }` typed automatically.
- **[NEW]** Middleware request/query schemas can be declared **statically** — `static get relatedRequestParameters()` / `static get relatedQueryParameters()`. The framework reads them without instantiating the middleware (avoids constructor side effects during route setup / codegen). Framework middlewares (`Pagination`) migrated.
- **[DEPRECATED]** The **instance** form of those getters (`get relatedRequestParameters()` / `relatedQueryParameters` / `relatedReqParameters`) is deprecated and **will be removed in v6** — migrate to the static form. It still works (the framework detects the override, instantiates as a fallback, and emits a one-per-class `DeprecationWarning`, code `ASF_DEP_MW_INSTANCE_SCHEMA`).
- **[FIX]** `setupVitest.ts` no longer imports framework-internal fixtures. The test-fixture controller (`SomeController`) is now registered inside its own test file via late `controllerManager.registerController()` (the adapter reads the registry live, so registration after `startServer` works). Consumer projects can use `@adaptivestone/framework/tests/setupVitest.js` without `Cannot find module './fixtures/...'` errors. `frameworkVitestSetup.*` is now `.npmignore`'d as framework-only.
- **[FIX]** Codegen now walks the `extends` chain when resolving middleware import paths. A child controller that inherits `static get middleware()` from its parent class no longer has those middlewares filtered out of its generated chain — codegen scans the parent's source file for the import line and emits the right `import type` in the child's `.routes.gen.ts`. Bare-package ancestors (e.g. a consumer extending the framework's `AbstractController` via `@adaptivestone/framework/modules/...`) are resolved too (since beta.55): codegen reads the installed package file through the importing file's module resolution (honoring the package `exports` map) and rewrites the ancestor's relative middleware imports into bare specifiers the consumer's gen file can resolve — the public subpath tree mirrors `src/`.
- **[FIX]** `getConfig()` types in `genTypes.d.ts` are emitted as inline **value-shape** types — each config value's structure rendered with value _types_ (`string`, `number`), never the literal values and never an `import()` reference. This avoids baking secret values into the generated file and avoids over-narrow literal types, while staying robust: the type is fully inline (no module resolution, so it can't silently degrade to `any` under stricter or preview TypeScript toolchains), and arrays stay **tuples** so per-element patterns like `Object.values(config.list[0])` keep precise types. (Replaces an earlier `typeof import('./config/foo.ts').default` reference form, which inferred array elements as a union with `?: undefined` keys — breaking `Object.values()` — and could resolve to `any` on some compilers.)

### Breaking changes (please read carefully)

- **[BREAKING]** No more global variables for testing and default user will not be created by default
- **[BREAKING]** All models now should be extended from `BaseModel`. This is a potential breaking change specially for `User` model.
- **[BREAKING]** Remove jest support for testing.
- **[BREAKING]** Move email module to separate package `@adaptivestone/framework-module-email`. Please use it if you want to send emails.
- **[BREAKING]** Remove `VIEWS` folders at all. Should not affect any user as this was not used internally.
- **[BREAKING]** Removed `noidemailer-sendmail-transport`. Not needed anymore and not recommended to use as well.
- **[BREAKING]** Remove `minimist` CLI parsing and replace it by `commandArguments` parser.
- **[BREAKING]** `vitest` v3 <https://vitest.dev/guide/migration.html>.
- **[BREAKING]** `i18next` v24 <https://www.i18next.com/misc/migration-guide#v23.x.x-to-v24.0.0>.
- **[BREAKING]** Possible breaking. Framework start using express 5 instead of express 4. Please follow express migration guide too <https://expressjs.com/en/guide/migrating-5.html>.
- **[BREAKING]** As part of express 5 migration `_` in rotes (middlewares) should have perameter. please replace `_` to `*splat`.
- **[BREAKING]** Default auth response changed to be unified. `{token, user}` => `{data:{token, user}}`.
- **[BREAKING]** `RateLimiter` now need to have `IpDetector` middleware before.
- **[BREAKING]** Removing `staticFiles` middleware as it not used in projects anymore. Docs with nginx config will be provided.
- **[BREAKING]** Remove default `AUTH_SALT`. It should be provided on a app level now.
- **[BREAKING]** Auth tokens & password hashing hardened (security). Session, password-recovery, and email-verification tokens are now random (`randomBytes`) and stored as SHA-256 hashes with an enforced expiry filter; passwords use a per-user random salt + a versioned scrypt scheme (`v2:scrypt:…`) with `AUTH_SALT` as a pepper. **On upgrade, all existing sessions, password-recovery links, and email-verification links become invalid** — stored plaintext tokens no longer match the hashed lookups, so users must log in again / request new links. Passwords migrate silently: a legacy hash is re-hashed to the new scheme on the user's next successful login (no batch migration is possible — the plaintext only exists at login). The login/recovery wire format is unchanged.
- **[BREAKING]** Minimum Node version is **24.0.0** (enforced via `engines`). The framework runs your TypeScript sources directly, with no build step, which relies on Node's native type stripping.
- **[BREAKING]** ESM only. No more commonJS. That help to fix a lot of bugs with tests and provides better development expirience.
- **[BREAKING]** Mongoose v8. <https://mongoosejs.com/docs/migrating_to_8.html>.
- **[BREAKING]** Mongoose v9. <https://mongoosejs.com/docs/migrating_to_9.html>.
- **[BREAKING]** Vitest v4 <https://vitest.dev/guide/migration.html#vitest-4>
- **[BREAKING]** `@redis/client` v6. Now defaults to the RESP3 protocol (was RESP2) and requires a Redis ≥6 server; pass `createClient({ RESP: 2 })` to keep v5 wire behavior. Also adds a default 5s command timeout. <https://github.com/redis/node-redis/blob/master/docs/v5-to-v6.md>
- **[BREAKING]** Yup is no longer bundled — it's now an **optional peer dependency** (`^1.7.0`). The framework runtime is validator-agnostic (Standard Schema) and fully decoupled from yup; built-in controllers use the zero-dependency `defineSchema` helper. Bring your own validator only if you want one — yup (≥1.7, which implements Standard Schema natively), zod, valibot, or arktype. If your own schemas use yup, add it to your `dependencies`.
- **[BREAKING]** Legacy `{validate, cast}` plain-object validators removed. Wrap as Standard Schema (~10 lines).
- **[BREAKING]** Yup `req:` context inside `.test()` / `.when()` removed. Use `this.parent` or move logic to handler.
- **[BREAKING]** Internal driver classes (`AbstractValidator`, `YupValidator`, `CustomValidator`) removed.
- **[BREAKING]** `ValidateService` surface trimmed to `{constructor, validate, resolve, register}`. Helpers like `validateReqData` removed.
- **[BREAKING]** `AbstractMiddleware.relatedQueryParameters` / `relatedRequestParameters` defaults changed from `yup.object().shape({})` to `null`. Override with any Standard Schema-conformant schema.
- **[BREAKING]** `BaseAppInfo.i18n` is now required (was optional in `FrameworkRequest`). Reflects runtime reality: `I18nMiddleware` is part of `HttpServer`'s default chain. If you removed I18n from your global chain, augment `BaseAppInfo` to relax the field.
- **[BREAKING]** OpenAPI / documentation generation removed: `framework documentation` and `framework getOpenApiJson` CLI commands, `DocumentationGenerator`, and `app.documentation` field deleted. Output was already partial after Standard Schema migration. Will return in later with per-vendor `toJsonSchema` support.
- **[BREAKING]** Path-pattern syntax narrowed. The new tree-based router supports literal segments, `:name` params (exactly one segment), and `{*name}` splats (zero or more segments to end of path). **Express 5's optional-param `{:name}` and inline regex are NOT supported.** If you had routes like `/fullpath/:paramOne/{:paramTwo}`, split into two explicit routes (`/fullpath/:paramOne` + `/fullpath/:paramOne/:paramTwo`) or restructure. Specificity is structural (static > param > splat); URL decoding is per-segment.
- **[BREAKING]** `AbstractController` constructor third argument `isExpressMergeParams` removed. The old default Express-router behavior of stripping parent params is gone — all matched params (across the full path, including the controller prefix) are available on `req.params`. If you relied on the merge-params toggle, no action needed in most cases; if you specifically depended on the strip behavior, restructure your handler to filter `req.params` keys.
- **[BREAKING]** The built-in `Home` controller no longer runs `GetUserByToken` globally. It previously declared `'/{*splat}': [GetUserByToken]`, and since `Home` mounts at `/` that landed on the route-tree root and ran on **every request**. `Home` now adds no middleware. Controllers still parse the token via their own/inherited `[GetUserByToken, Auth]`; only routes that don't include it themselves (e.g. ad-hoc `registerRoute` endpoints) lose the implicit `req.appInfo.user`. See the beta.55 note below.

### Bug Fixes

- **[FIX]** Codegen's `extends`-walk now follows the _exported_ controller's parent, not the first `class … extends` in the file. A helper or secondary class declared before the controller (e.g. `class Helper extends X` … `export default class Ctrl extends Y`) used to hijack the walk, so middleware inherited from the controller's real parent was silently dropped from the generated `req.appInfo` types. The parent is now resolved from the `export default`/`export class` declaration (falling back to the last `class … extends`).
- **[FIX]** Codegen's import scanner now parses semicolon-less (ASI) imports. Statements were terminated only at `;` or end-of-file, so under a no-semicolon style (Prettier `semi: false`, StandardJS) consecutive `import` lines collapsed into one and all but the first binding were dropped — quietly losing those middlewares' type narrowing. A statement now also ends at the newline after its specifier string closes; `;`-terminated, multi-line `{ … }`, and side-effect (`import './x'`) imports are unaffected.
- **[FIX]** The `extends`-walk no longer mistakes a **regex literal** for a class declaration. `parseExtendsParent` scanned the whole file, so a regex such as `/export default class Z extends Wrong/` lexically before the real controller hijacked the walk and dropped the controller's inherited middleware. Regex-literal bodies are now blanked (alongside comments and strings) before the scan.
- **[FIX]** A controller whose exported class has **no `extends`** (`export default class Ctrl {}`) no longer inherits a helper class's parent. The scan used to fall through to the last `class … extends` in the file — a sibling helper's — and merge its middleware; it now returns "no parent" when the exported class declares none.
- **[FIX]** A malformed import specifier with a **trailing backslash** (`import X from './a\'`) no longer breaks the generated file or swallows the imports that follow it. Specifiers containing a backslash or a Unicode line separator (U+2028 / U+2029) are now rejected, and the scanner no longer honors `\`-escapes inside a specifier (a real one has none), so the string closes at its quote.
- **[FIX]** Multi-line import-attributes clauses (`import x from './x.json'` then `with { type: 'json' }` on the next line) no longer end the import prologue early and drop every later import; the clause is folded into the statement.
- **[FIX]** `req.appInfo.user` is typed as the hydrated **document**, not the Mongoose model class. Codegen's `AppModels` augmentation emitted `User: GetModelTypeFromClass<…>` (the model class) where the runtime assigns `InstanceType<…>`, so after `npm run gen` `user.id` / `user.email` stopped type-checking. The augmentation now wraps the model in `InstanceType<GetModelTypeFromClass<…>>` (while `getModel('User')` correctly keeps returning the class). Verified with a `tsc` probe.
- **[FIX]** Codegen now skips colocated `.d.ts` / `.gen.d.ts` files when discovering controllers, matching the runtime loader. A capitalized declaration file next to your controllers passed the `.ts`-only filter, reached the AST extractor, parsed as "no controller class," and — since non-analyzable controllers are a hard error — made `npm run gen` throw, blocking route-type generation for _every_ controller.
- **[FIX]** A non-literal `static get middleware()` in an **ancestor** controller is no longer silently dropped. The `extends`-walk treated "this ancestor builds its middleware Map dynamically" the same as "this ancestor declares no middleware," so it walked past and emitted the child with an empty middleware chain (and `req.appInfo` missing those fields) with no error. It now stops and throws, naming the controller — symmetric with the same getter on the controller itself.
- **[FIX]** A route entry with no statically identifiable handler — object shorthand (`{ handler }`), an optional-chained handler (`this?.x`), or a spread (`{ ...defaults, handler }`) — now throws instead of silently dropping the route from the generated types.
- **[FIX]** Codegen's `extends`-walk now also follows the `export { Ctrl as default }` form (including the ES2022 string-literal name `export { Ctrl as "default" }`). Previously only `export default …` was recognized; the `as default` re-export fell through to "last class wins," so a trailing helper class could hijack the walk (wrong `extends` / routes).
- **[FIX]** Codegen now discovers **`.js` controllers** like the runtime loader does. A plain-JavaScript controller used to be invisible to `npm run gen`: it got no `.routes.gen.ts`, and — since codegen computes cross-controller middleware bleed from all controllers at once — its root-scoped middleware was missing from _other_ controllers' generated `req.appInfo` types. `.js` sources are parsed by the same AST front-end (`.gen.js` / `.test.js` are skipped, mirroring the loader), and the gen file's self-import keeps the controller's real extension.
- **[FIX]** `RateLimiter` no longer turns a **backing-store outage into a 429 for everyone**. `rate-limiter-flexible` rejects with a `RateLimiterRes` when the limit is hit but with an `Error` when the store (Redis/Mongo) fails; the middleware treated both as "limit hit" and returned `429 Retry-After: 1` on every request during an outage (and logged "Too many requests", misdirecting investigators). Store errors are now distinguished (`instanceof Error`) and **fail open** with an error-level log; the redis/mongo limiters also get a `RateLimiterMemory` **insurance limiter** so brute-force protection degrades to per-process memory instead of vanishing.
- **[FIX]** `Cache.getSetValue` no longer **deadlocks a key forever** when Redis fails mid-request. The request-coalescing map entry was only cleared on the happy path, so a Redis error after the entry was stored left a permanently-pending promise that every future call for that key awaited — surviving Redis recovery. The whole body is now wrapped so the entry always settles and clears (`finally`); the in-flight promise gets a no-op `.catch` (no `unhandledRejection` when a single caller's `onNotFound` throws), the cache write is best-effort (logged, never fails the request), and an `undefined` result skips the write instead of crashing. A cache **read/connect failure now degrades to computing the value via `onNotFound`** (cache outage ≠ request outage — slow, not broken) rather than throwing; only `onNotFound`'s own errors propagate.
- **[FIX]** A failed HTTP `listen()` (`EADDRINUSE` / `EACCES`) no longer leaves a **silent zombie process**. The server socket had no `'error'` listener, so a bind failure surfaced as an `uncaughtException` that the global handler only logged — the process kept running, healthy-looking to a supervisor that doesn't probe the port, while serving nothing. The bind error is now caught and the process exits non-zero so a supervisor restarts it with backoff.
- **[FIX]** Custom (non-console, non-sentry) winston transports now actually load. The constructor check in `#createLogger` was **inverted** — a transport whose default export _is_ the constructor (every normally-published winston transport) failed the guard, got a "not a constructor" log, and was silently dropped; only an unusual CJS double-wrapped shape happened to load. The export is now unwrapped (default export, then the CJS-interop `default.default`) and validated **once** before `new`, and the dynamic `import()` has a `.catch` so a typo'd module name logs a friendly error instead of an unhandled rejection.
- **[FIX]** Boolean environment variables are no longer coerced backwards. `config/log.ts` read `process.env.LOGGER_SENTRY_ENABLE || false` and `… || true`, but env values are strings — `"false"`/`"0"` are **truthy**, so `LOGGER_SENTRY_ENABLE=false` _enabled_ Sentry and `LOGGER_CONSOLE_ENABLE` could never disable the console. A new `envBool(name, default)` helper (`src/helpers/env.ts`) parses them explicitly (only `"true"`/`"1"` are `true`; unset/empty falls back to the default), and both log flags now use it.
- **[FIX]** The migration runner no longer silently skips **branch-merged migrations**. Pending files were chosen by comparing each filename timestamp against the timestamp of the _most recently applied_ record — so a migration merged in later but stamped earlier than one already deployed was filtered out and **never ran** (no error, no log). Pending is now a **set difference** against the applied filenames (`distinct('migrationFile')`), so any unapplied file runs regardless of timestamp ordering, executed in filename order (run-then-record preserved). The run is also wrapped in the `Lock` model (`acquireLock('migrations')`) so two simultaneous deploys can't run migrations twice; a run that can't take the lock warns and returns `false`.
- **[FIX]** `Lock` model correctness. (1) `acquireLock` **steals an expired lock atomically** — `findOneAndUpdate({ _id, expiredAt: { $lt: now } }, …, { upsert: true })` instead of `create`, so a crashed holder's lock is reclaimable immediately rather than after Mongo's TTL-reaper lag (up to ~60s); the unique-`_id` upsert race still yields exactly one winner under contention. (2) `waitForUnlock` registers its change stream **before** re-checking existence (closing a missed-delete window where the promise could hang forever), adds an `'error'` handler (an unhandled stream error — e.g. on a non-replica-set Mongo — would otherwise crash the process), and accepts an optional `timeoutMs`. Locks remain **advisory** — no ownership token, `releaseLock` is unconditional; release only from the flow that acquired it — now documented on the statics.
- **[FIX]** `RequestParser` (the global multipart/urlencoded/json body parser) now bounds and cleans up file uploads, and normalizes field shapes. **(1) Limits:** it ran on every request with formidable's defaults (~200 MB/file, no total/count cap), so any unauthenticated client could spool large bodies to any path. Conservative limits now come from `config.http.requestParser` (`maxFileSize` 20 MB, `maxTotalFileSize` 50 MB, `maxFiles` 10, `maxFields` 1000, `maxFieldsSize` 2 MB; per-mount params override), and limit-exceeded errors return **413** instead of 400. **(2) Temp-file cleanup:** spooled files were **never deleted** (disk exhaustion over time). Every file formidable opens is now unlinked when the response finishes (`finish`) or aborts (`close`) — a handler that wants to keep an upload must move/copy it before responding. **(3) Field shapes:** multipart/urlencoded fields arrive as arrays while json fields are scalars; a single-value field is now collapsed to a scalar (json untouched, repeated keys stay arrays), fixing consumers like `GetUserByToken` that did `token.replace(...)` and threw a 500 on a urlencoded token.
- **[DOCS]** The per-route `bodyParsing` option now documents that **only `'parsed'` takes effect** — `'raw'` and `'none'` are reserved for v5.1 and currently do nothing (the parser is mounted globally, so `req.rawBody` is never set and the stream is always consumed). The matcher plumbing for the mode ships in v5; the implementation (parser registry + `req.rawBody`, enabling webhook signature verification) is planned for v5.1. Previously the type/JSDoc advertised `'raw'`/`'none'` as working.
- **[BREAKING]** **[SECURITY]** `POST /auth/send-recovery-email` and `POST /auth/send-verification` no longer leak account existence. They returned **400** (`auth.errorUExist`) for an unknown email and **200** for a known one — a clean unauthenticated oracle for "does this address have an account." Both now return an identical **200** regardless (the work happens only for a real account), with a generic message (`auth.recoveryEmailSent` / `auth.verificationEmailSent`, added to `en`/`ru`). The email dispatch is **fire-and-forget** (errors logged), so the known-email path doesn't block on token generation + SMTP — closing the response-latency timing oracle too. **Wire change:** frontends that branched on the old 400 must update — treat 200 as "if the account exists, an email was sent." (`register` still reports duplicate email/nickname — registration inherently confirms existence — and stays rate-limited via the controller's `RateLimiter`.)
- **[SECURITY]** Stop writing live credentials to logs. `GetUserByToken` logged the raw body token **and** the full `Authorization` header at `verbose`; `Auth.ts` logged the **entire user document** (password hash + all session/recovery/verification tokens) at `debug` during verify/recovery; `CreateUser` logged `JSON.stringify(user)` at `info`. With Sentry wired or debug/verbose enabled, those reached log storage / a third party. All now log identifiers only — token/header **presence** (not value), and `user.id` / `email` instead of the document.
- **[NEW]** **[SECURITY]** Standard security response headers, **on by default**, applied to every response path (routes, 404, 405, errors — mounted globally before the adapter). `config.http.securityHeaders` ships `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`. `Strict-Transport-Security` is in the config but **off by default** (sending HSTS while also serving plain HTTP in dev causes browser lock-in — set `max-age=…; includeSubDomains` when always behind TLS). Set any header value to `null` to omit it, or `enabled: false` to turn the whole set off. No `helmet` dependency. `x-powered-by` remains disabled.
- **[SECURITY]** CORS config hardening (docs + boot warning, no behavior change). `config.http.corsDomains` no longer recommends `[/./]` (which reflects **every** origin); the comment now points to explicit origin strings and **anchored** regex examples — an unanchored `/example\.com/` also matches `evil-example.com` and `example.com.attacker.io`. The `Cors` middleware logs a boot-time warning for any regex origin that isn't anchored (`^…$`). Matching semantics and the (still-absent) `Access-Control-Allow-Credentials` are unchanged.
- **[BREAKING]** Package `exports` are scoped to the intended public surface instead of a global `"./*": "./dist/*"` wildcard, which had made **every** internal file (`codegen/*`, `commands/*`, `config/*`, routing internals, …) importable and therefore semver-frozen the moment 5.0 lands. Exported now: `server.js`, `Cli.js`, `types.js`, `folderConfig.js`, `modules/*`, `models/*`, `helpers/*`, `services/*`, `controllers/*`, `tests/*`, `migrations/*` (`Cli.js` is the consumer CLI bootstrap — `import Cli from '@adaptivestone/framework/Cli.js'`). Internal subpaths (`codegen/*`, `commands/*`, `locales/*`, top-level entries) are no longer importable as `@adaptivestone/framework/<path>` — they were never intended public API, and the CLI loads commands/migrations by filesystem path (unaffected). The bare-specifier paths codegen emits (`server.js`, `models/*`, `modules/*`, `services/*`) all remain exported. See the README "Public API & stability" section for the tier policy that licenses refactoring `helpers/*` and `services/*` in minors.
- **[FIX]** **Fail fast at boot** (policy: fail at boot, stay up per-request). (1) A model that fails to initialize now **throws** — naming the model and its file — so `startServer` rejects, instead of being logged-and-skipped and resurfacing later as a confusing request-time crash. (2) `AUTH_SALT` is asserted at boot when the auth flow is active; missing → boot throws with the `npm run cli generateRandomBytes` hint (`config/auth.ts` now reads `process.env.AUTH_SALT` honestly — the boot check owns the messaging). (3) `uncaughtException` now logs and `process.exit(1)` — after an uncaught throw the process state is undefined, so a visible crash-loop under an orchestrator beats serving from a corrupted state (`unhandledRejection` stays log-only). (4) The Express 500 handler logs via winston and guards `res.headersSent` — a handler that throws mid-stream no longer crashes with `ERR_HTTP_HEADERS_SENT`.
- **[NEW]** **Mongo is required, and boot enforces it.** `startServer` now throws if no Mongo connection string is configured (`MONGO_DSN`) — rather than lazily skipping models and letting every database-using route 500 at request time. The AUTH_SALT boot check is correspondingly unconditional. Disable or replace any built-in controller (e.g. the built-in auth) by filename-shadowing it in your controllers folder (documented in the README). The default controller middleware stays `[GetUserByToken, Auth]` (secure-by-default).
- **[FIX]** One-Server-per-process is now an explicit contract. The second-`Server` throw — previously a bare "App instance is already set" — explains the rule and points at the fix (per-file test isolation, or the new **test-only** `resetAppInstance()` from `helpers/appInstance.ts`, which clears the singleton but NOT mongoose/redis/env state). Documented in the README.
- **[FIX]** `Sequence.getSequence` passes the id to `findByIdAndUpdate` directly (was a filter object that only worked by accidental Mongoose casting) and retries once on the E11000 upsert race.
- **[FIX]** Pagination `?limit=abc` / `?limit=-5` no longer become an unbounded query — a malformed or non-positive limit falls back to the configured default and is clamped to `maxLimit` (`0` meant "no limit" to Mongoose and bypassed the cap).
- **[FIX]** The route adapter stops the middleware chain when the client aborts mid-request (`res.destroyed`), not just on normal completion; the controller validation wrapper guards `res.headersSent` before its 400/500 (a handler that already streamed no longer crashes with `ERR_HTTP_HEADERS_SENT`).
- **[FIX]** CLI argument handling (`BaseCli`): required-check uses `=== undefined` (so `--flag=false` / `--name=""` satisfy a required option), an unknown flag prints usage instead of crashing, the extension strip uses a suffix regex, and a user-set `MONGO_APP_NAME` is no longer clobbered.
- **[FIX]** Request logs record the path, not `req.url` — the query string can carry secrets (e.g. `?verification_token=…`). `clearNamespace` uses non-blocking `SCAN` with a `${namespace}-` prefix instead of `KEYS *namespace*`. A missing configured folder throws a message naming the folder/path instead of a raw `ENOENT`.
- **[NEW]** Clustered deployments: the primary forwards `SIGTERM`/`SIGINT` to workers (each drains via its own handler) and exits once they're gone.
- **[CHANGE]** The auth config option `isAuthWithVefificationFlow` was renamed to `isAuthWithVerificationFlow` (the previous spelling was a typo). The old key still works but logs a one-time deprecation warning and will be removed in v6.
- **[SECURITY]** Resetting a password (`POST /auth/recover-password`) now revokes all of the user's existing session tokens, so any session created before the reset is invalidated.
- **[CHANGE]** Removed dead code: the unused `src/views/*.pug` templates (no `pug` dependency), the unread `config.validate.controllerValidationAbortEarly`, the no-op `consoleLogger` level filter, and the debug `console.log` on the prod entrypoint.
- **[CHANGE]** Added a packaging smoke test (`npm run smoke`, CI workflow `packaging.yml`): packs the tarball, installs it into a throwaway consumer, and verifies the **published dist** — public entry points import (catching broken built-import paths, the cluster-bug class) and internal subpaths stay unexported (the exports map). The TS-source test suite can't see dist-only breakage.
- **[FIX]** Router static-child lookup is now **O(1)** instead of a per-request linear scan. The tree matcher's `lookupStaticChild` walked every static child of every node on the path with a `toLowerCase()` allocation per child — and since `caseSensitive` is always `false` in production, that scan was the _only_ path requests took (the O(1) branch was dead). Static children are now keyed by lowercase segment at registration time, so the now-always case-insensitive match is a single `Map.get`. Nodes keep their original-cased `segment` (display / `formatTree` / codegen paths unchanged — gen output byte-identical). Segments differing only by case now fold onto one node (case-insensitive matching already treated them as one); a same-method collision surfaces via the existing conflicting-handler error.
- **[FIX]** Redis connection helper now caches the **connect promise**, not the bare client. A second concurrent caller could get the client before its `connect()` resolved (double-connect on a half-built socket), a failed first connect cached a dead client forever (no retry), and the synchronous accessor fired `connect()` in an uncaught IIFE (process-level `unhandledRejection` when Redis was down at boot). Concurrent callers now await one connect, a failed connect clears the cache so the next call retries, and the sync accessor logs connection failures instead of crashing.

### Internal

- **[CHANGE]** `npm run gen` now generates types from a single **AST front-end** (`oxc-parser`) — the boot-based codegen (`importResolution`, the ghost controller, app boot) has been removed. It parses controller and model sources directly, reuses the real `RouteRegistry.flatten()` for middleware chains, and emits — with **no app boot, no model imports (no Mongoose load), and no live-class identity matching** (the binding is read straight off the import node, retiring the whole regex reconstruction bug class). For declarative controllers the output is **byte-identical** to the old codegen (proven against the framework's own `Auth`/`Home` + fixtures before the boot path was removed); literal `routes`, `static get middleware()`, `getHttpPath()`, content-type request maps, and route-level `middleware` are all supported. Adds `oxc-parser` as a dependency (codegen runs in consumer projects).
- **[BREAKING]** Route-type codegen requires **statically analyzable controllers**. A controller whose `routes` / `static get middleware()` / `getHttpPath()` is built dynamically (loops, conditionals, computed values) can no longer be reflected — `npm run gen` now throws and names the controller instead of booting the app to read it. Make those getters return literal structures (the framework's own controllers and the audited consumer projects already do).

---

## [5.0.0-beta.55] - 2026-06-06

- **[FIX]** Codegen no longer emits an empty middleware chain for a controller's root (`/`) route. `chainFor` keyed the flattened-route lookup with a trailing slash for a `/` route under a non-root prefix (e.g. `POST /` on a controller mounted at `/file` was looked up as `POST /file/` while `RouteRegistry.flatten()` emits `POST /file`), so the route's middleware came back empty and the generated `req.appInfo` lost every middleware-provided field. Path joining now mirrors the registry (segment join, no trailing slash).
- **[FIX]** Codegen resolves middleware whose local import binding differs from its exported class name. The emit step matched chain entries against the controller's imports by class name, but the import map is keyed by the local binding — so a default export imported under another name (e.g. `import Auth from '.../Auth.js'` where the class is `AuthMiddleware`) was dropped from the generated type (and would otherwise have emitted an unbound `typeof AuthMiddleware`). The live class is now carried through and matched by module identity to recover the real binding (`Auth`). Affected the built-in `Auth` and `Role` middlewares.
- **[FIX]** Codegen resolves inherited default middleware through **bare-package** ancestors. A consumer controller relying on `AbstractController`'s default `static get middleware()` (without re-declaring it) extends the framework via a bare specifier (`@adaptivestone/framework/modules/AbstractController.js`); codegen previously skipped such ancestors, leaving the inherited `[GetUserByToken, Auth]` out of the generated `req.appInfo` type. Codegen now resolves the ancestor through the importing file's module resolution (honoring the package `exports` map) and rewrites the ancestor's relative middleware imports into bare specifiers the consumer's gen file can resolve. Re-declaring the middleware Map is no longer required to get typed `appInfo`.
- **[FIX]** Codegen rebases inherited middleware import paths when the parent controller lives in a **different directory** than the child. The `extends`-chain walk previously emitted the ancestor's relative import paths verbatim — correct only when parent and child share a folder — so a controller inheriting middleware from a parent elsewhere in the tree got a wrong relative path (and the middleware was then silently dropped from the type when the path failed to resolve). Ancestor relative imports are now rebased to the child's gen-file directory.
- **[NEW]** Golden-fixture codegen test (`src/codegen/routeTypes.golden.test.ts`): runs the real boot-free `generateRouteTypes` over fixture controllers, then `tsc`-checks the generated types against handlers that read `req.appInfo.user` without a guard. String-level assertions can't catch a wrong _type_ (e.g. an empty `UnionAppInfoProvides<readonly []>`); this gate type-checks the output and would have caught every codegen bug fixed in this release.
- **[FIX]** `Auth` middleware now narrows `req.appInfo.user` to **required**. `AuthMiddleware` rejects unauthenticated requests at runtime but declared no `provides`, so behind `[GetUserByToken, Auth]` the user stayed optional (`user?`) and every handler needed an `if (!user)` guard purely to satisfy types. It now declares `static get provides()` returning `{ user: InstanceType<TUser> }`; `UnionAppInfoProvides` intersects it with `GetUserByToken`'s optional `user?` and collapses to a required `user`. Type-only — runtime unchanged.
- **[FIX]** `req.appInfo.user` now follows a project's OWN `User` model when it replaces the framework's, instead of always typing as the framework `User`. `GetUserByToken`/`Auth` resolve the user type through an augmentable `AppModels` interface (exported from `models/User.ts`), and `npm run gen` emits the binding into `genTypes.d.ts` automatically — the same mechanism that already types `app.getModel('User')`. Falls back to the framework `User` when not replaced; no consumer action needed beyond running codegen. (Previously the middleware `provides` hardcoded the framework `User`, so a replaced model's fields were missing from `appInfo.user` even though `getModel('User')` was correct.)
- **[CHANGE]** Removed the unused `source` field from `MiddlewareEntry` (`services/http/routing`). It was a write-only placeholder that no code read — codegen resolves middleware import paths from controller source instead — so it and its plumbing through `normalizeMiddleware`/`normalizeMiddlewares` are gone. If you constructed `MiddlewareEntry` objects directly (rare), drop the `source` property.
- **[BREAKING]** The built-in `Home` controller no longer registers `GetUserByToken` on a root-level `'/{*splat}'` scope. Because `Home` mounts at `/`, that middleware landed on the route-tree root and ran on **every request app-wide** — a hidden global default that couldn't be opted out of (a controller declaring empty middleware still ran it). `Home` now adds no middleware (it's a public route); controllers still parse the user token via their own/inherited `[GetUserByToken, Auth]`. **Impact:** if you relied on `req.appInfo.user` being populated on routes that don't themselves include `GetUserByToken` (e.g. ad-hoc `registerRoute` endpoints), add the middleware explicitly. Re-add `[GetUserByToken]` to your home controller for a token-aware home.

---

## [5.0.0-beta.54] - 2026-06-05

- **[FIX]** `getConfig()` types in `genTypes.d.ts` are now inline **value-shape** types (value _types_ like `string`, with arrays kept as **tuples**) instead of the `typeof import('./config/foo.ts').default` reference form introduced in beta.52. The reference form inferred array config elements as a union with `?: undefined` keys, which broke `Object.values()` over a config item (it widened to `any`) and could resolve to `any` outright on stricter/preview TypeScript (e.g. older `tsgo` builds) — a regression that surfaced only in CI for projects whose local type-checker differed. The value-shape form keeps `Object.values()` and per-element typing precise and is robust across compilers (it resolves no module), while still never serializing a literal config value into the generated file.

---

## [5.0.0-beta.53] - 2026-06-05

- **[NEW]** Codegen reads controllers without running their constructors. `generatetypes` now introspects each controller via a prototype-only "ghost" (`Object.create(Class.prototype)`) instead of `new Controller(app, prefix)`, so config reads, client construction, and other constructor side effects no longer fire during type generation. Runtime is unchanged — handlers still bind to real instances.
- **[DEPRECATED]** A controller whose `routes` getter reads **constructor-set state** is deprecated. Codegen transparently falls back to instantiating it (so nothing breaks) and emits a one-per-class `DeprecationWarning`, code `ASF_DEP_CTOR_ROUTES`. Make `routes` independent of constructor state; the instantiation fallback **will be removed in v6**.
- **[FIX]** Model-using CLI commands now wait for the MongoDB connection before running. Previously `#mongooseConnect()` was fire-and-forget, so a CLI command (`isShouldInitModels`) could fire its first query before the connection was established and rely on mongoose's buffer (default 10s `bufferTimeoutMS`) — causing intermittent "buffering timed out" failures on slow connects. Now `initAllModels({ waitForConnection: true })` (used only by model-using CLI commands) blocks until the connection is ready, with explicit progress logs (`Connecting to MongoDB…`, `MongoDB connection established in Nms`, `waiting … → ready after Nms`). Modelless commands (e.g. `generatetypes`) and the HTTP server are unaffected — the server stays lazy (requests buffer until ready).

---

## [5.0.0-beta.52] - 2026-06-04

- **[NEW]** Middleware request/query schemas can be declared **statically** — `static get relatedRequestParameters()` / `static get relatedQueryParameters()`. The framework reads them without instantiating the middleware (avoids constructor side effects during route setup / codegen). Framework middlewares (`Pagination`) migrated.
- **[DEPRECATED]** The **instance** form of those getters (`get relatedRequestParameters()` / `relatedQueryParameters` / `relatedReqParameters`) is deprecated and **will be removed in v6** — migrate to the static form. It still works (the framework detects the override, instantiates as a fallback, and emits a one-per-class `DeprecationWarning`, code `ASF_DEP_MW_INSTANCE_SCHEMA`).
- **[FIX]** `getConfig()` types in `genTypes.d.ts` are now emitted as references to each config module's type (`typeof import('./config/foo.ts').default`) instead of a serialized snapshot of the resolved runtime value. The old value-based approach had two real problems: env-only fields (e.g. `connectionString: process.env.MONGO_DSN`) **silently vanished** from the type when the env var was unset at gen time (`JSON.stringify` drops `undefined`), and populating the env var to keep them **baked the secret value into the committed file**. Reference-based types keep env-only fields (typed `string | undefined`), never serialize a value, and avoid over-narrow literal types (`port` is `string | number`, not `3300`). _(Superseded in beta.54 — see above.)_

---

## [5.0.0-beta.51] - 2026-05-31

- **[NEW]** `KeyValue` model: a minimal persistent key/value store backed by MongoDB for lightweight caching, runtime config, and feature flags.
- **[NEW]** `defineSchema<Output>(validate)` helper (`@adaptivestone/framework/services/validate/defineSchema.js`) — wrap a plain validate function into a zero-dependency Standard Schema. Codegen reads its `Output` generic for handler request types via `StandardSchemaV1.InferOutput`.
- **[NEW]** `File` type exported from `@adaptivestone/framework/types.js` — vendor-neutral uploaded-file type (aliases formidable's `PersistentFile` today; re-points at the web-standard `File` after the P3 parser swap). Validate uploads with your validator's idiom, e.g. `z.instanceof(File)`.
- **[NEW]** Content-type-keyed request schemas: a route's `request` can be a map (`{ 'application/json': schemaA, 'multipart/form-data': schemaB }`, mirrors OpenAPI `requestBody.content`). The framework validates with the schema matching the request's `Content-Type` (415 on no match) and `req.appInfo.request` becomes a `contentType`-discriminated union; codegen emits the union automatically. Media-type matching is case-insensitive and ignores parameters (`; charset=...`); `contentType` is a reserved field on the validated request object.
- **[CHANGE]** Built-in `Auth` controller and `Pagination` middleware now validate with `defineSchema` instead of yup. The framework runtime and built-ins are yup-free.
- **[BREAKING]** `yup` moved from `dependencies` to an optional `peerDependency`. It is no longer bundled. Apps that use yup schemas (including `YupFile`) must add `yup` to their own `dependencies`. Zod/Valibot/ArkType users are unaffected.
- **[BREAKING]** `@redis/client` v6. Now defaults to the RESP3 protocol (was RESP2) and requires a Redis ≥6 server; pass `createClient({ RESP: 2 })` to keep v5 wire behavior. Also adds a default 5s command timeout. <https://github.com/redis/node-redis/blob/master/docs/v5-to-v6.md>
- **[DEPRECATED]** `YupFile` (`@adaptivestone/framework/helpers/yup.js`) — removed in v6. Validate files via the new `File` export + your validator's `instanceof` idiom instead.

---

## [5.0.0-beta.50] - 2026-05-25

- **[FIX]** Tree-based router: different HTTP methods at the same param position can now use different `:name` segments. Previously, `PUT /:slug` and `POST /:event` on the same controller would either throw at boot ("conflicting param children") or silently use the first-registered name for all methods (`req.params.event` → `undefined`). Each `HandlerEntry` now carries its own `paramNames` array — the tree is structural only, param naming is per-handler.

---

## [5.0.0-beta.49] - 2026-05-18

- **[FIX]** Codegen: fix router name resolution in generated route types.
- **[UPDATE]** Codegen output improvements.

---

## [5.0.0-beta.48] - 2026-05-11

- **[NEW]** Codegen emits route metadata (`methodName`, `controllerClass`, `sourceFile`) on `HandlerEntry.meta`.
- **[NEW]** `Pagination` middleware declares `static get provides()` — routes with `Pagination` in their chain get `req.appInfo.pagination` typed automatically.
- **[NEW]** Codegen emits `appInfo.query` from route-level `query:` schemas.
- **[NEW]** Codegen deduplicates identical union branches.

---

## [5.0.0-beta.47] - 2026-05-11

- **[UPDATE]** Tree-based route type generation improvements.
- **[UPDATE]** Dependencies update.

---

## [5.0.0-beta.46] - 2026-05-11

- **[NEW]** Tree-based `RouteRegistry` replaces Express's hidden router internally. One global tree, walkable by codegen / OpenAPI / MCP emitters.
- **[NEW]** Per-controller route type generation (`npm run gen` emits `<File>.routes.gen.ts`).
- **[NEW]** Standard Schema validation (Yup ≥1.7, Zod, Valibot, ArkType supported).
- **[NEW]** Boot-time route tree log at `verbose` level.
- **[NEW]** Boot-time warnings on misconfigured routes / middleware Maps.
- **[NEW]** `app.controllerManager.registerController(ControllerClass, prefix?)` for explicit registration.
- **[FIX]** `setupVitest.ts` no longer imports framework-internal fixtures.
- **[FIX]** Codegen walks the `extends` chain when resolving middleware import paths.
- **[BREAKING]** Path-pattern syntax narrowed (no Express 5 optional-param `{:name}` or inline regex).
- **[BREAKING]** `AbstractController` constructor third argument `isExpressMergeParams` removed.
- **[BREAKING]** Legacy `{validate, cast}` plain-object validators removed.
- **[BREAKING]** Yup ≥1.7 required. Schemas must implement Standard Schema.
- **[BREAKING]** `ValidateService` surface trimmed. Helpers like `validateReqData` removed.
- **[BREAKING]** OpenAPI / documentation generation removed (will return later).

---

## [5.0.0-beta.45] - 2026-03-28

- **[BREAKING]** rate-limiter-flexible v9->v10
- **[BREAKING]** typecript v5->v6

---

## [5.0.0-beta.44] - 2026-02-22

- **[NEW]** Logout method
- **[Update]** set model typing

---

## [5.0.0-beta.43] - 2026-01-24

- **[FIX]** Fix typo in peerDeps

---

## [5.0.0-beta.42] - 2026-01-24

- **[BREAKING]** Mongoose v9. <https://mongoosejs.com/docs/migrating_to_9.html>.

---

## [5.0.0-beta.41] - 2026-01-17

- **[UPDATE]** Update deps
- **[NEW]** Bearer scheme support
- **[NEW]** redisConnection helper

---

## [5.0.0-beta.40] - 2025-12-15

- **[UPDATE]** Update `rate-limiter-flexible` to v9.
- **[UPDATE]** Remove 'winston-transport-sentry' and implementcustom logic based on 'sentry' itself (from v9.14 sentry have native winston support)

## [5.0.0-beta.39] - 2025-10-25

- **[UPDATE]** rete limiter. Do not create index on mongo if we have "process.env.test === 'true'"

---

## [5.0.0-beta.38] - 2025-10-25

- **[UPDATE]** update dependencies
- **[UPDATE]** update rate limiter Mongo option to not create an index by default when NODE_ENV=test
- **[UPDATE]** the default User model now uses roles and permissions with the String type (previously was any, for historical reasons). To avoid changes on Mongoose 8.19 as it affects User model https://github.com/Automattic/mongoose/issues/15699
- **[BREAKING]** Vitest v4 <https://vitest.dev/guide/migration.html#vitest-4>

---

## [5.0.0-beta.36] - 2025-08-24

- **[UPDATE]** i18nService update loading to avoid race conditions

---

## [5.0.0-beta.36] - 2025-08-24

- **[UPDATE]** i18nService update method names

---

## [5.0.0-beta.35] - 2025-08-24

- **[NEW]** Introduce i18nService (ability to user i18n not only inside middleware)

---

## [5.0.0-beta.34] - 2025-08-23

- **[NEW]** I18nMiddlewareAppInfo type

---

## [5.0.0-beta.33] - 2025-08-21

- **[NEW]** consumeResult changed to be more flexible

---

## [5.0.0-beta.32] - 2025-08-21

- **[NEW]** Ip detector middleware - add getIpAdressFromIncomingMessage function to allow user middleware as a detector of id adresses without middleware

---

## [5.0.0-beta.31] - 2025-08-21

- **[NEW]** Rate limiter middleware - add consumeResult function to allow user middleware as a regular rate limiter

---

## [5.0.0-beta.30] - 2025-08-01

- **[FIX]** Fix CLI mongo app name generation (64 symbols limit)

---

## [5.0.0-beta.29] - 2025-07-31

- **[FIX]** Fix CLI mongo app name generation (128 symbols limit)

---

## [5.0.0-beta.28] - 2025-07-29

- **[UPDATE]** Inside CLI allow to have a negative values
- **[UPDATE]** Update deps.

---

## [5.0.0-beta.27] - 2025-06-27

- **[UPDATE]** Remove eslint, prettiver and move to biome
- **[UPDATE]** Update types.
- **[UPDATE]** Update deps.

---

## [5.0.0-beta.26] - 2025-06-19

- **[UPDATE]** Update types.
- **[UPDATE]** Update tests (more ts).

---

## [5.0.0-beta.25] - 2025-06-17

- **[UPDATE]** Update types.

---

## [5.0.0-beta.24] - 2025-06-16

- **[UPDATE]** Update types.

---

## [5.0.0-beta.23] - 2025-06-16

- **[BREAKING]** No more global variables for testing and default user will not be created by default
- **[NEW]** Test helpers getTestServerURL, serverInstance, setDefaultUser, setDefaultAuthToken and createDefaultTestUser.

---

## [5.0.0-beta.22] - 2025-06-10

- **[UPDATE]** Update types.

---

## [5.0.0-beta.21] - 2025-06-09

- **[FIX]** Fix bug with missed model options.

---

## [5.0.0-beta.20] - 2025-06-09

- **[FIX]** Fix bug with `Lock` model index.
- **[NEW]** `BaseModel` add `Virtuals`.

---

## [5.0.0-beta.19] - 2025-06-08

- **[NEW]** Introducing new model type. `BaseModel`. Features - simplifie works with typescript. And based on statics.
- **[BREAKING]** All models now should be extended from `BaseModel`. This is a potential breaking change specially for `User` model.

---

## [5.0.0-beta.18] - 2025-06-08

- **[UPDATE]** Move away connection from `mongooseModels` to server itself (preparation for different model types).
- **[BREAKING]** potential. We are removed callback from `mongooseModels` contrctuctor. It was not used in code.
- **[NEW]** Add `appInstance` helper to access app instance from anywhere without passing it.

---

## [5.0.0-beta.17] - 2025-05-26

- **[NEW]** Add `GenerateTypes` command.

---

## [5.0.0-beta.16] - 2025-05-26

- **[UPDATE]** Update deps.
- **[UPDATE]** New app getter `internalFilesCache`.
- **[UPDATE]** Command new static props to load `isShouldGetModelPaths`.

---

## [5.0.0-beta.15] - 2025-04-24

- **[FIX]** Fix missing folder `migrations` in `dist` folder (hope that will be finally).

---

## [5.0.0-beta.14] - 2025-04-24

- **[FIX]** Fix missing folder `migrations` in `dist` folder.

---

## [5.0.0-beta.13] - 2025-04-23

- **[UPDATE]** Only process `.ts` or `.js` files (not `.map` files).

---

## [5.0.0-beta.12] - 2025-04-23

- **[BREAKING]** Remove jest support for testing.
- **[NEW]** Initial move to typescript. potentially breaking.
- **[NEW]** Introduce `src` and `dist` folders.

---

## [5.0.0-beta.11] - 2025-04-02

- **[NEW]** Commands typing.
- **[NEW]** Commands support TS files.
- **[UPDATE]** Update deps.

---

## [5.0.0-beta.9] - 2025-02-19

- **[BREAKING]** Move email module to separate package `@adaptivestone/framework-module-email`. Please use it if you want to send emails.
- **[NEW]** App now contains `frameworkFolder` folder the framework located. Mostly for modules usage.
- **[BREAKING]** Remove `VIEWS` folders at all. Should not afffect any user as this was not used internally.
- **[UPDATE]** Update typing.
- **[UPDATE]** Change `redis` -> `@redis/client` as we are using only client from pakage.
- **[BREAKING]** Removed `noidemailer-sendmail-transport`. Not needed anymore and not recommended to use as well.

---

## [5.0.0-beta.8] - 2025-02-16

- **[UPDATE]** Update deps.
- **[NEW]** `Lock` model for working locks via mongoDB.

---

## [5.0.0-beta.7] - 2025-02-09

- **[UPDATE]** Update deps.
- **[UPDATE]** Change `vitest` shutdown behavior as mongo driver v6.13 change befaviur that affect us (`MongoClient.close` now closes any outstanding cursors).

---

## [5.0.0-beta.5] - 2025-01-26

- **[BREAKING]** Remove `minimist` CLI parsing and replace it by `commandArguments` parser.
- **[UPDATE]** Migrated from `eslint-plugin-import` to `eslint-plugin-import-x`.
- **[UPDATE]** Migrate to eslint 9 and away from aibnb styles (they are abonded).

---

## [5.0.0-beta.4] - 2025-01-26

- **[NEW]** On shutdown event now after timeout we are forcing to shutdown.

---

## [5.0.0-beta.2] - 2025-01-26

- **[UPDATE]** Update deps.
- **[NEW]** Add ability to skip mongo model init in CLI env.
- **[NEW]** Now each mongo connection on CLI have own name and inslude command name there too (`getMongoConnectionName` in command).

---

## [5.0.0-beta.1] - 2025-01-21

- **[UPDATE]** Update deps.
- **[BREAKING]** `vitest` v3 <https://vitest.dev/guide/migration.html>.

---

## [5.0.0-alpha.26] - 2025-01-04

- **[UPDATE]** Update deps.
- **[UPDATE]** New commands view in CLI.

---

## [5.0.0-alpha.24] - 2024-11-22

- **[UPDATE]** Update deps.
- **[BREAKING]** `i18next` v24 <https://www.i18next.com/misc/migration-guide#v23.x.x-to-v24.0.0>.

---

## [5.0.0-alpha.23] - 2024-11-10

- **[UPDATE]** Update deps.

---

## [5.0.0-alpha.22] - 2024-10-29

- **[UPDATE]** Update deps.
- **[FIX]** Fix optional routing parameters.

---

## [5.0.0-alpha.21] - 2024-10-27

- **[BREAKING]** Possible breaking. Framework start using express 5 instead of express 4. Please follow express migration guide too <https://expressjs.com/en/guide/migrating-5.html>.
- **[BREAKING]** As part of express 5 migration `_` in rotes (middlewares) should have perameter. please replace `_` to `*splat`.
- **[UPDATE]** Update deps.
- **[UPDATE]** Mailer uses `await import()` for startup speedup.

---

## [5.0.0-alpha.20] - 2024-10-26

- **[UPDATE]** Update deps.
- **[UPDATE]** `#realLogger` do not throw error in a scecific cases (`model.toJSON({virtual:true})`).

---

## [5.0.0-alpha.19] - 2024-10-23

- **[NEW]** Added `modelSchemaOptions` for models.

---

## [5.0.0-alpha.18] - 2024-10-07

- **[BREAKING]** Default auth response changed to be unified. `{token, user}` => `{data:{token, user}}`.
- **[UPDATE]** `RateLimiter` updae key generation.

---

## [5.0.0-alpha.17] - 2024-10-05

- **[NEW]** `generateRandomBytes` command.
- **[UPDATE]** Update deps.

---

## [5.0.0-alpha.16] - 2024-10-02

- **[UPDATE]** No warning of direct usage `body` and `query`.
- **[UPDATE]** Update deps.

---

## [5.0.0-alpha.15] - 2024-09-26

- **[BUG]** Fix bug with pagination.
- **[UPDATE]** Update deps.

---

## [5.0.0-alpha.14] - 2024-09-23

- **[NEW]** Add types for `Abstract` model (wip).

---

## [5.0.0-alpha.13] - 2024-09-06

- **[UPDATE]** Update deps.
- **[UPDATE]** Update `i18n` internal implementation.
- **[CHANGE]** Disable https server view.

---

## [5.0.0-alpha.12] - 2024-09-04

- **[UPDATE]** Update deps.

---

## [5.0.0-alpha.11] - 2024-08-08

- **[UPDATE]** Update deps.

---

## [5.0.0-alpha.10] - 2024-07-29

- **[UPDATE]** Update deps.
- **[NEW]** `IpDetector` middleware that support detecting proxy and `X-Forwarded-For` header.
- **[BREAKING]** `RateLimiter` now need to have `IpDetector` middleware before.

---

## [5.0.0-alpha.9] - 2024-07-15

- **[UPDATE]** Update deps.
- **[BREAKING]** Removing `staticFiles` middleware as it not used in projects anymore. Docs with nginx config will be provided.
- **[BREAKING]** Remove default `AUTH_SALT`. It should be provided on a app level now.
- **[BREAKING]** Vitest 2.0.0 <https://vitest.dev/guide/migration.html#migrating-to-vitest-2-0>.

---

## [5.0.0-alpha.8] - 2024-05-10

- **[UPDATE]** Replace `dotenv` with `loadEnvFile`.
- **[UPDATE]** Replace `nodemon` with `node --watch` (dev only).
- **[BREAKING]** Minimum node version is 20.12 as for now (`process.loadEnvFile`).

---

## [5.0.0-alpha.7] - 2024-04-12

- **[UPDATE]** Deps update.

---

## [5.0.0-alpha.6] - 2024-03-03

- **[UPDATE]** Update internal documentation (`jsdoc`, `d.ts`).

---

## [5.0.0-alpha.5] - 2024-02-29

- **[UPDATE]** More verbose errors for rapsing body request.
- **[UPDATE]** Deps update.

---

## [5.0.0-alpha.4] - 2024-02-17

- **[UPDATE]** Update `rate-limiter-flexible` to v5.
- **[CHANGE]** Cache update `redis.setEX` to `redis.set(..,..,{EX:xx})` as `setEX` deprecated.

---

## [5.0.0-alpha.3] - 2024-02-14

- **[UPDATE]** Deps update.
- **[FIX]** `Migration` commands apply.

---

## [5.0.0-alpha.2] - 2024-01-25

- **[UPDATE]** Deps update.

---

## [5.0.0-alpha.1] - 2023-12-04

- **[BREAKING]** Vitest 1.0.0 <https://vitest.dev/guide/migration.html#migrating-from-vitest-0-34-6>.
- **[BREAKING]** ESM only. No more commonJS. That help to fix a lot of bugs with tests and provides better development expirience.
- **[BREAKING]** Mongoose v8. <https://mongoosejs.com/docs/migrating_to_8.html>.

---

## Older versions

Release notes for previous major versions are archived in separate files:

- [v4.x](./CHANGELOG_V4.md)
- [v3.x](./CHANGELOG_V3.md)
- [v2.x](./CHANGELOG_V2.md)
- [v1.x](./CHANGELOG_V1.md)
