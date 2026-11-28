# Prepare framework 5.7.1

## Goal and decisions

Prepare **5.7.1**, a patch with the follow-ups to 5.7.0 that app upgrades
reported (PR #88), and the dependencies updated in range.

- **No password hash at start.** 5.7.0 computed the login-timing hash whenever
  the HTTP server started (one scrypt per start, test servers included). Now,
  until one is stored, each unknown-account login computes it instead of
  checking against it: the same one scrypt, so nothing runs at start.
- **`File` is the framework's own type** (TH8). Built from formidable's types
  in 5.7.0, it was `any` in apps without `@types/formidable`. The parser is
  internal and will be replaced, so no published declaration imports it now.
  The type keeps `filepath`, `originalFilename`, `mimetype` and `size`; the
  value stays the parser's class for `instanceof`.
- **Dependencies** updated in range; `oxc-parser` ^0.160.0, generated types
  byte-identical; Biome 2.6.9. `npm audit`: 0 vulnerabilities.

## Dropped on the way (user decisions, 2026-11-28)

- **An `auth.precomputeLoginTimingHash` setting** to skip the hash at start:
  the framework should work without settings for this.
- **`@types/formidable` and `@types/express` in `dependencies`**: apps must not
  depend on the HTTP internals. Express types stay public until
  [drop-express](../later/drop-express.md) in v6.
- **A second yup check** that reported the other fields' errors next to a list
  sent to a trimmed string (FW26 follow-up): about 130 lines, two review rounds
  found real bugs in it, known wrong answers remained. Such a request answers
  as in 5.7.0. The rule for yup's future is on the
  [backlog card](../queued/app-upgrade-findings.md): never drop the yup driver
  alone, since yup's Standard Schema `validate` does not strip unknown fields.

## Review

Astra and Sol reviewed the branch. Fixed from their findings: concurrent first
unknown-account logins waited for each other; `originalFilename` can be
`undefined` (octet-stream without `X-File-Name`); the packaging smoke test
asserts that `@types/formidable` cannot be resolved; a changelog line promised
wrong-password timing for legacy-hash accounts. Their findings on the second
yup check led to dropping it.

## Verification

On the merged branch (`9f2e1cb`): Biome, both TypeScript configurations,
Node `npm test` with Redis 1219/1219, Bun `npm run test:bun` 1189/1189,
`npm run smoke`, `npm run smoke:bun`; CI green on PR #88 and on main.

## Publish

1. Merge the release PR.
2. The owner publishes `npm publish` from main.
3. Tag `5.7.1` on the merge commit and a GitHub release with the changelog
   section.
4. Merge the docs PR (adaptivestone/framework-documentation#45) and move the
   example project to 5.7.1.
