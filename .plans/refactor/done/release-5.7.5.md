# Prepare framework 5.7.5

## Goal

Recheck the 5.7.4 defensive review against GitHub main 001061a. Prepare one
compatible security and correctness patch, with no changes to the 5.8 pipeline.
Leave publication, tagging and Git history to the owner.

## Scope and decisions

- User and Auth. Revoke obsolete sessions and email tokens when credentials
  change, including CreateUser updates. Reset verification on changed email.
  Preserve rehash semantics, one-write recovery and token concurrency guards.
  Shorten new password recovery links to 30 minutes (configurable).
  Protect built-in User JSON, add the two missing token indexes and prevent
  storage of login responses in HTTP caches.
- HTTP. Prevent malformed role configuration from granting access. Decode
  JSON consistently across chunks, keep parser errors value-free, bound the
  whole multipart body and the header names and values of each part.
  Preserve 413 and cleanup behavior.
- Logging. Log method and route template only. Extend default key masking
  to credential fields used by the framework.
  Preserve the log-redaction contract for message text and custom lists.
- Deployment. Check dependency resolution and prepare explicit guidance on
  trusted proxies, route and account limits, store fallback and model writes.
  Keep the established v5 defaults where a silent policy change would break
  deployments. Per-route parsing (FW4), rate policy design (TH3/FW11),
  general error text policy (FW1) and email normalization remain in their
  existing plans. No migration of application data.
- Release. Update versions, changelog, upgrade notes and plan index. Exclude
  repository instructions, the test tsconfig and compiled example suites
  found in the first archive. Retain public test helpers.

## Files

- src/models/User.ts and tests, src/commands/CreateUser.test.ts,
  src/controllers/Auth.ts and tests, src/services/http/builtInResponse.test.ts,
  src/config/auth.ts
- src/services/http/middleware/{Role,RequestParser,RequestLogger}.ts and tests,
  src/services/http/routing/middlewareNormalization.ts and tests,
  src/config/{http,log}.ts, src/services/logging/redaction.ts and tests
- package.json, package-lock.json, .npmignore, CHANGELOG.md, README.md,
  .plans/refactor/README.md, this plan and queued/app-upgrade-findings.md

## Verification

Base commit 001061ae191ab5f6c0a1ba727c6eee11b81eb881 matched main and 5.7.4.

- Node 26.13.1, `npm test` with Redis and a MongoDB replica set. All 1,304
  tests passed with no skips. A Redis outage test timed out once while the
  distribution was building. The separate run passed within the normal limit.
- `npm run check`, `npm run check:types`, `npm run check:types:tests` passed.
  Both type checks used code generation and one checker.
- Both `npm audit` and `npm audit --omit=dev` reported zero vulnerabilities.
  Upgrading the test helper removed its old driver. The application database
  dependency did not change.
- `npm run smoke` and `npm run smoke:bun` (1.4.0 and 1.4.5, MongoDB
  required) passed. Verified all 415 files of the packed distribution
  against the release checkout after the builds.
- `npm run test:bun` passed all 1,274 tests on each of Bun 1.4.0 and 1.4.5.
  The local Redis container stopped during the first 1.4.5 run. After
  restoring it, both the affected suites and a full rerun passed.
- Added regression coverage for CLI and document updates, stale token
  creation and redemption, login response headers, role parameters,
  log masking, JSON split at every byte boundary and multipart limits.

## Dependency refresh before publication

The [dependency follow-up](dependencies-5.7.5.md) updates the lockfile,
parser and formatter on top of the merged release PR. Use the final merge
commit on main for the package and tag.

## Release and rollout

1. Check the changelog date on publication day. The owner reviews the diff,
   merges it, publishes the npm package and creates tag 5.7.5 and a GitHub
   release. No publication is part of this preparation.
2. Have applications review the README upgrade notes. When auto-indexing is
   off, add both token indexes through a controlled migration. They are
   ordinary indexes on nested fields. A TTL index could delete a whole user.
3. Check existing password recovery links against the application's policy.
   A link issued before the upgrade retains its stored expiry until it is
   used, revoked or expires.
4. Keep the multipart header regression when upgrading Formidable. The
   adapter observes its 3.x multipart stream to count header names and values
   before `onPart`. The total request cap also covers boundaries and padding.
