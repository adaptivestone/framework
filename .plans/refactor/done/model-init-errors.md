# Model initialization errors

**Status:** Implemented, unreleased (2026-12-20).
**Origin:** INS-91, a consumer's automatic index build fails during API startup.

## Problem

Mongoose starts `Model.init()` on registration and catches it with its own
no-op handler, so a failed automatic index build (an `IndexOptionsConflict`, a
unique index that meets duplicates) was silently swallowed: no `error` event,
no unhandled rejection, nothing in the logs.

## Decision

Right after the loader registers a model (BaseModel or legacy AbstractModel),
subscribe synchronously to the model's documented `index` event, and to the
same event of each discriminator present in `model.discriminators`. An event
carrying an error is logged once at error level through the app logger with
the model's (or discriminator's) name and the original error; a successful
build logs nothing. Do not call `init()` again: it re-emits the schema `init`
event, so plugins listening to it would run twice. Index builds stay
asynchronous and non-fatal, and Mongoose's effective `autoIndex` setting
(including the CLI default) decides whether a build, and so an event, happens.

## Files

- `src/server.ts`, `src/server.test.ts`
- `CHANGELOG.md`
- This plan and `.plans/refactor/README.md`

## Out of scope

Index reconciliation, fail-fast configuration, changes to logger transports,
and changes to the connection startup contract. Discriminators added after
the loader runs are not watched.

## Verification

- A real TTL index options conflict (MongoDB code 85) produces one error-level
  transport record with the model name and MongoDB diagnostic, without an
  unhandled rejection. The same conflict on a discriminator's own index
  produces one record under the discriminator's name. The schema `init` event
  fires once per registered model. Disabled automatic indexing reports nothing.
- With the listener removed, the conflict and discriminator tests fail; with
  the earlier `init().catch()` approach, the `init` and discriminator tests fail.
