# Prepare framework 5.7.3

## Goal and decisions

Prepare **5.7.3**, a patch with three fixes an app reported after 5.7.2, and
one found while planning 5.8. The
owner chose a patch now over waiting for 5.8 (decided 2026-11-30): the app
moves its route schemas from yup to zod 4 once this is on npm.

- **zod issues get i18n `params`.** The Standard Schema driver passed zod's
  issues on as they are, so a message key set through
  `z.config({ customError })` was translated without its values. For zod
  only, issues now carry yup's names: `min`/`max` (inclusive), `more`/`less`
  (exclusive, e.g. `.gt(0)`, `.positive()`), `length` (exact `.length(n)`,
  which zod reports as `too_small`/`too_big` with `exact: true`), `values`
  (enum and literal options, joined with `, ` exactly as yup's `oneOf`; zod 4
  only, zod 3 uses other codes), and a custom refinement's own `params`. A
  zod 4 date bound (epoch milliseconds in the issue) is passed as a `Date`.
  The submitted input is never copied. The
  convention was agreed with the app: one set of locale strings serves both
  validators. A missing `inclusive` (only from a hand-written `addIssue`)
  counts as exclusive, as zod's own messages treat it.
- **The yup OpenAPI export keeps bounds.** `describe()` lists them as tests:
  string/array `min`/`max`/`length` → `minLength`/`maxLength` or
  `minItems`/`maxItems` (the tighter bound wins when combined), number `min`/
  `max` → `minimum`/`maximum`, and the same tests with `more`/`less` params
  (`moreThan`, `lessThan`, `positive()`, `negative()`) → the exclusive
  keywords. `email()`/`url()`/`uuid()` → `format`; the first `matches()` →
  `pattern` only for a regex without flags that is valid in Unicode mode
  (JSON Schema tools compile it with `u`). A `ref()` bound is left out.
  Planned for 5.9 with the OpenAPI work; moved here by the owner.
- **CLI stop handlers from the constructor.** `Cli.run()` installed the
  SIGTERM/SIGINT handlers at its first line, so app code between
  `new Cli(…)` and `cli.run()` (the documented `server.init()` before `run()`)
  had none; with Node as PID 1 in a container the signal was dropped. `Cli`
  now installs them when it is constructed and removes them when `run()`
  ends; a later `run()` installs them again. No new API; semantics unchanged.
  Planned for 5.8; moved here by the owner.
- **A middleware rejecting without a reason stops the request.** Found while
  planning 5.8 (2026-12-01): the v1 bridge treated a rejection with a falsy
  reason (such as `undefined`, `null`, `0`, `''` or `false`) as `next()`, so
  the handler ran. A rejection is now always an error; `next()` with no argument still
  continues. Added by the owner on 2026-12-04.

- **Dependencies.** Every package moves to the newest version its range
  allows (lockfile), as in 5.7.1; the `oxc-parser` dev dependency moves to
  ^0.161.0 and `biome.json` to the 2.6.10 schema. The generated types are
  byte-identical; `npm audit` finds 0 vulnerabilities. Asked by the owner on
  2026-12-06.

## Verification

On `54ae774` plus the 5.7.3 changes, rerun on 2026-12-06 after the review
follow-ups and the dependency update:

- `npm test` with Redis: 1281 pass, 0 fail.
- `npm run test:bun`: 1251 pass, 0 fail.
- `npm run check`, `npm run check:types`, `npm run check:types:tests`: clean.
- `npm run smoke` and `npm run smoke:bun` (with MongoDB): pass.
- New tests: 13 for zod `params` (including a translation through
  i18next and date bounds as dates), 7 for the yup bounds (including a
  pattern invalid in Unicode mode), a listener-count suite for the `Cli`
  constructor, and a child-process test where SIGTERM during app code before
  `run()` emits `'shutdown'` and exits 143, and five for a middleware that
  rejects with `undefined`, `null`, `0`, `''` or `false` (the first four failed
  before the fix).

## Publish

1. Set the release date in the CHANGELOG heading, then merge the release PR.
2. The owner publishes `npm publish` from main.
3. Tag `5.7.3` on the merge commit and a GitHub release with the changelog
   section.
4. Docs: the zod `params` names in the validation chapter, the CLI note that
   handlers start at construction. Tell the app it is on npm.
