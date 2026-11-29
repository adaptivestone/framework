# CLI lifecycle: signals, one error report, Mongo options (5.7.2)

**Status**: ✅ implemented 2026-11-29 (branch `feat/cli-lifecycle`); ships in 5.7.2.
**Origin**: an app's CLI asks against 5.7.1 (four items). The app forked
`BaseCli.run()` and preconnected Mongo itself to work around them.

## Problems

1. **No signal handling in the CLI.** Only the HTTP server installs
   SIGTERM/SIGINT handlers. In a container where Node is PID 1, the kernel drops
   a signal with no handler, so a command ignores `podman stop` until SIGKILL.
   Elsewhere the process dies without `'shutdown'`.
2. **No boundary between startup and the command.** `BaseCli.run()` keeps the
   command local; an app that needs to know when a command starts (or to run
   code after `server.init()`) copies `run()`.
3. **A CLI Mongo connection failure is reported three times**: by the connect
   (`Can't install mongodb connection…`), by `initAllModels({ waitForConnection })`
   (`MongoDB connection failed — aborting…`), and by the entry point.
4. **`config/mongo` cannot pass driver options**; `mongoose.connect` gets only
   `appName`. Apps need e.g. `socketTimeoutMS` bounded for HTTP and unbounded
   for CLI commands (migrations, `syncindexes`).

## Decisions (owner, 2026-11-29)

- **Signals: per-command opt-in, no config key.** `Cli.run()` (the standalone
  CLI, not `Server.runCliCommand` inside an HTTP process) installs SIGTERM and
  SIGINT handlers for its whole run and removes them at the end.
  - During startup, and for a command without a grace period, a signal emits
    `'shutdown'` and exits with 128 + signal number (143 / 130).
  - A command gets `this.signal` (an `AbortSignal`, never aborted outside the
    CLI) and `static stopGracePeriodMs` (default `0`). With a period, the first
    signal aborts `this.signal`; the command's return value then sets the exit
    code as usual. When the period runs out, the CLI exits 143 / 130.
  - A second signal exits at once.
  - If the app or the command installed its own listener for that signal, the
    CLI leaves the signal to it, so existing handlers keep working.
- **Mongo options: `options` + `cliOptions`** in `config/mongo`. `options` goes
  to `mongoose.connect` for every entry point; in the CLI, `Cli.run()` merges
  `cliOptions` over it key by key (not deep) after `server.init()`. Values pass
  unchanged (`0`, `false` included); a key set to `undefined` removes the
  option, so the connection string decides. An `appName` key in the merged
  options wins over `MONGO_APP_NAME`. Marking the server as a CLI instead was
  rejected: a nested `app.runCliCommand()` would re-enter `Cli.run()`.
- **One report for a CLI startup failure.** On the CLI path the connect and
  `initAllModels` no longer log; `Cli.run()` logs the failure once (through the
  logger, or `console.error` if it does not exist yet), emits `'shutdown'` and
  resolves `false`, so the entry point exits 1 without printing it again. The
  HTTP server's connect failure is still logged once by the connect.
- **Hook between startup and the command: not built.** The app calls
  `await cli.server.init(…)` itself, configures its logger, then
  `await cli.run()`; `init()` is idempotent, and the app logger and command
  loggers are created on first use. Regression tests now pin those three
  facts (and `BaseCli.server` stays public). Signal handling covers the app's
  other reason (knowing whether a command is running).
- **The app's or command's own listener is checked when the signal arrives**
  (a worker command adds its handler only before it claims work). The CLI's
  handlers are prepended, so a `once` listener is still counted.

## Out of scope

- A global stop timeout or any new config key besides the two Mongo keys.
- Changing what `Server.runCliCommand` does inside an HTTP process (no handlers;
  `this.signal` is never aborted there).

## Done when (met)

Child-process tests cover: a signal during startup, a command without a grace
period, a command that stops within its period (exit by its return value), a
period that runs out, a second signal, and a command with its own handler.
Unit tests cover the Mongo options merge and the single failure report. Full
gates (Node, Bun, types, Biome, smoke) pass; CHANGELOG, README upgrade notes and
the docs describe `this.signal`, `stopGracePeriodMs` and the Mongo keys.
