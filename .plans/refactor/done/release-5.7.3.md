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
  (enum and literal options, joined with `, ` exactly as yup's `oneOf`), and a
  custom refinement's own `params`. The submitted input is never copied. The
  convention was agreed with the app: one set of locale strings serves both
  validators. A missing `inclusive` (only from a hand-written `addIssue`)
  counts as exclusive, as zod's own messages treat it.
- **The yup OpenAPI export keeps bounds.** `describe()` lists them as tests:
  string/array `min`/`max`/`length` → `minLength`/`maxLength` or
  `minItems`/`maxItems` (the tighter bound wins when combined), number `min`/
  `max` → `minimum`/`maximum`, and the same tests with `more`/`less` params
  (`moreThan`, `lessThan`, `positive()`, `negative()`) → the exclusive
  keywords. `email()`/`url()`/`uuid()` → `format`; `matches()` → `pattern`
  only for a regex without flags. A `ref()` bound is left out. Planned for
  5.9 with the OpenAPI work; moved here by the owner.
- **CLI stop handlers from the constructor.** `Cli.run()` installed the
  SIGTERM/SIGINT handlers at its first line, so app code between
  `new Cli(…)` and `cli.run()` (the documented `server.init()` before `run()`)
  had none; with Node as PID 1 in a container the signal was dropped. `Cli`
  now installs them when it is constructed and removes them when `run()`
  ends; a later `run()` installs them again. No new API; semantics unchanged.
  Planned for 5.8; moved here by the owner.
- **A middleware rejecting without a reason stops the request.** Found while
  planning 5.8 (2026-12-01): the v1 bridge treated a rejection with a falsy
  value (`throw undefined`, `Promise.reject()`) as `next()`, so the handler
  ran. A rejection is now always an error; `next()` with no argument still
  continues. Added by the owner on 2026-12-04.

## Verification

On `54ae774` plus the 5.7.3 changes, 2026-12-04, and again on 2026-12-06 with the
same results:

- `npm test` with Redis: 1278 pass, 0 fail.
- `npm run test:bun`: 1248 pass, 0 fail.
- `npm run check`, `npm run check:types`, `npm run check:types:tests`: clean.
- `npm run smoke` and `npm run smoke:bun` (with MongoDB): pass.
- New tests: 12 for zod `params` (including a translation through
  i18next), 6 for the yup bounds, a listener-count suite for the `Cli`
  constructor, and a child-process test where SIGTERM during app code before
  `run()` emits `'shutdown'` and exits 143, and four for a middleware that
  rejects with `undefined`, `null`, `0` or `''` (they failed before the fix).

## Publish

1. Set the release date in the CHANGELOG heading, then merge the release PR.
2. The owner publishes `npm publish` from main.
3. Tag `5.7.3` on the merge commit and a GitHub release with the changelog
   section.
4. Docs: the zod `params` names in the validation chapter, the CLI note that
   handlers start at construction. Tell the app it is on npm.
