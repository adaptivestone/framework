# Prepare framework 5.7.4

## Goal and decisions

Prepare **5.7.4**, a patch with one fix an app reported on 2026-12-06. The
owner asked for a patch now rather than waiting for 5.8.

- **The `runCluster` primary exits under pm2 fork mode.** pm2 in fork mode
  starts the app with an IPC channel and loads its metrics module into the
  process, which adds `process.on('message', …)`. In a forked child a
  `'message'` listener keeps the IPC channel referenced, so after `finish()`
  in `supervisePrimary` set `process.exitCode` and resolved, the primary's
  event loop never drained: it stayed alive until pm2's `kill_timeout` and was
  killed (about 60% of the app's restarts). The worker path already closed its
  channel after the drain (`server.ts`); the primary had no equivalent. Not a
  5.7 regression: 5.6.1 behaves the same.
- **Fix.** `finish()` disconnects the primary's IPC channel on the next turn
  (`setImmediate`, guarded by `process.connected`), so code right after
  `await runCluster(…)` can still call `process.send`. A `process.send` after a
  later `await` meets a closed channel; the primary is meant to exit at that
  point. No new API or config.
- **Not changed.** pm2's metrics module also runs inside each worker and can
  call `process.exit(1)` after the worker disconnects its channel; apps avoid it
  with `pmx: false` in the pm2 app config. That is pm2 behaviour, a docs note at
  most.

## Verification

On `fda9450` plus the fix, 2026-12-06:

- `npm test` with Redis: 1282 pass, 0 fail.
- `npm run test:bun`: 1252 pass, 0 fail.
- `npm run check`, `npm run check:types`, `npm run check:types:tests`: clean.
- `npm run smoke` and `npm run smoke:bun` (with MongoDB): pass.
- New test (`src/tests/shutdown.test.ts`, fixture `clusterIpcPrimary.ts`): a
  forked `runCluster` primary with a `'message'` listener exits 0 within 5 s of
  SIGTERM and still delivers a `process.send` made right after
  `await runCluster(…)`. Without the fix it timed out on Node and Bun; a
  synchronous disconnect makes it fail with `ERR_IPC_CHANNEL_CLOSED`.

## Publish

1. Set the release date in the CHANGELOG heading if it is published on another
   day, then merge the release PR.
2. `npm publish` from main (owner).
3. Tag `5.7.4` and create the GitHub release.
4. Tell the requesting app the version is out.
