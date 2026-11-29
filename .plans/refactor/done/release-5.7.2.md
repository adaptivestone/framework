# Prepare framework 5.7.2

## Goal and decisions

Prepare **5.7.2**, a patch with an app's CLI requests against 5.7.1 (PR #91,
plan card [cli-lifecycle](cli-lifecycle.md)) and a yup fix from the same app
(PR #93).

- **The CLI stops on SIGTERM and SIGINT.** The standalone CLI exits with 143 or
  130 after `'shutdown'`, during startup too. A command that needs time sets
  `static stopGracePeriodMs` and returns when `this.signal` aborts; an app's or
  command's own listener takes over. Owner's choice: per-command opt-in, no
  config key.
- **A CLI startup failure is reported once**, and `Cli.run()` resolves `false`.
- **`config/mongo` `options` and `cliOptions`** (owner's choice of shape):
  merged key by key in the CLI, values unchanged, `undefined` removes a key,
  the app's `appName` wins over `MONGO_APP_NAME`.
- **No startup hook.** The app confirmed that calling `cli.server.init()`
  before `cli.run()` is enough; tests now pin what that relies on.
- **Yup: unknown keys named like `Object.prototype` members** (`constructor`,
  `toString`, `__proto__`, …) answered 500 on every yup route: yup 1.7.1 reads
  the schema's fields with a plain property lookup. On that `TypeError` the
  driver now drops such keys where an object schema does not declare them and
  validates again. Owner's choice: its own PR, merged before this one.
- **Dependencies:** rate-limiter-flexible 11.6.2 (lockfile, in range).
- **Not in 5.7.2:** the yup → JSON Schema export dropping bounds (same app
  report) is on the [backlog card](../queued/app-upgrade-findings.md) for 5.8.

## Review

The app's maintainers reviewed the design before the code: exit codes 143/130
(their scheduled units already treat 143 as success), the own-listener check
at signal time (a worker adds its handlers after it starts), and the Mongo
merge rules. Known trade-offs, stated in PR #91: an immediate stop exits right
after `'shutdown'`, so async teardown may be cut; in a CLI process
`getConfig('mongo').options` shows the merged `cliOptions`.

## Verification

On the feature branch: Biome, both TypeScript configurations, Node `npm test`
with Redis 1247/1247, Bun `npm run test:bun` 1217/1217 (a first run under
heavy machine load had 5 hook timeouts in unrelated files), `npm run smoke`,
`npm run smoke:bun`; CI green on PR #91 (Node 24/26, Bun 1.4.0/latest,
packaging, codecov/patch). The yup fix: Node suite with Redis, both type
checks, Biome; CI green on PR #93, codecov/patch included.

## Publish

1. Merge the release PR.
2. The owner publishes `npm publish` from main.
3. Tag `5.7.2` on the merge commit and a GitHub release with the changelog
   section.
4. Merge the docs PR (adaptivestone/framework-documentation#48), tell the app
   it is on npm, and move the example project to 5.7.2.
