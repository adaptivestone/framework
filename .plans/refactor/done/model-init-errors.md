# Model initialization errors

**Status:** Implemented, unreleased (2026-12-20).
**Origin:** INS-91, a consumer's automatic index build fails during API startup.

## Decision

Handle the Mongoose initialization promise as each model is registered, for
both BaseModel and legacy AbstractModel. Log a rejection once through the app
logger with the model name and original error. Keep index builds asynchronous
and honor Mongoose's effective `autoIndex` setting, including the CLI default.

## Files

- `src/server.ts`, `src/server.test.ts`
- `CHANGELOG.md`
- This plan and `.plans/refactor/README.md`

## Out of scope

Index reconciliation, fail-fast configuration, changes to logger transports,
and changes to the connection startup contract.

## Verification

- A real TTL index options conflict (MongoDB code 85) produces one error-level
  transport record with the model name and MongoDB diagnostic, without an
  unhandled rejection. Disabled automatic indexing succeeds without errors.
- `npm test`: 1302/1302 passed with MongoDB Memory Server. Redis-dependent
  suites skipped because Redis was unavailable.
- `npm run check`, both type checks and `npm run smoke` passed.
