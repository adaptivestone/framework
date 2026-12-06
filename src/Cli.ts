import mongoose from 'mongoose';
import type { TFolderConfig } from './folderConfig.ts';
import { describeThrown } from './helpers/logger.ts';
import type AbstractCommand from './modules/AbstractCommand.ts';
import BaseCli from './modules/BaseCli.ts';
import type { IApp } from './server.ts';
import Server from './server.ts';

/** Exit code when a signal stops the CLI: 128 + the signal number. */
const SIGNAL_EXIT_CODES = { SIGTERM: 143, SIGINT: 130 } as const;

type StopSignal = keyof typeof SIGNAL_EXIT_CODES;

/** Log through the app logger, or the console before the logger exists. */
const log = (
  app: IApp,
  level: 'info' | 'warn' | 'error',
  message: string,
  error?: unknown,
) => {
  let args: unknown[] = [message, error];
  if (error === undefined) {
    args = [message];
  } else if (typeof error !== 'object' || error === null) {
    // The logger reads an error's message and stack from an object only.
    args = [`${message} ${describeThrown(error)}`];
  }
  try {
    (app.logger[level] as (...a: unknown[]) => unknown)(...args);
    return;
  } catch {
    // The logger is built from the config, which may not be loaded yet.
  }
  console[level](...args);
};

/**
 * Stop the CLI on SIGTERM / SIGINT, unless the app or the command listens for
 * that signal itself. Returns the controller aborted for a running command
 * and a function that removes the handlers.
 */
const installStopSignalHandlers = (
  app: IApp,
  runningCommand: () => typeof AbstractCommand | null,
) => {
  const controller = new AbortController();
  // Tests run in-process: the runner owns the process signals.
  if (process.env.FRAMEWORK_TEST) {
    return { controller, remove: () => {} };
  }
  let stopping = false;
  let graceTimer: NodeJS.Timeout | undefined;

  const exitNow = (code: number) => {
    app.events.emit('shutdown');
    // Exit right away: a command that settles after the teardown (a query on
    // the closed connection) must not exit with its own code first.
    process.exit(code);
  };

  const handlers = (Object.keys(SIGNAL_EXIT_CODES) as StopSignal[]).map(
    (signal) => {
      const handler = () => {
        // Prepended, so this runs before any `once` listener removes itself.
        if (process.listenerCount(signal) > 1) {
          return;
        }
        const code = SIGNAL_EXIT_CODES[signal];
        if (stopping) {
          process.exit(code);
        }
        stopping = true;
        log(app, 'info', `${signal} received — stopping`);

        const Command = runningCommand();
        if (!Command) {
          // Startup: no command is running yet.
          exitNow(code);
          return;
        }
        const gracePeriodMs = Command.stopGracePeriodMs;
        if (!(gracePeriodMs > 0)) {
          exitNow(code);
          return;
        }
        controller.abort();
        graceTimer = setTimeout(() => {
          log(
            app,
            'warn',
            `The command did not stop within ${gracePeriodMs}ms after ${signal} — exiting`,
          );
          exitNow(code);
        }, gracePeriodMs);
        graceTimer.unref();
      };
      process.prependListener(signal, handler);
      return { signal, handler };
    },
  );

  const remove = () => {
    clearTimeout(graceTimer);
    for (const { signal, handler } of handlers) {
      process.off(signal, handler);
    }
  };
  return { controller, remove };
};

/**
 * A CLI entry. SIGTERM / SIGINT stop it from construction until `run()` ends,
 * so app code that runs before `run()` is covered too.
 */
class Cli extends BaseCli {
  /** The stop handlers added by the constructor, until `run()` takes them. */
  private stopSignals: ReturnType<typeof installStopSignalHandlers> | null;

  constructor(serverConfig: TFolderConfig) {
    mongoose.set('autoIndex', false); // we do not need create indexes on CLI.
    const server = new Server(serverConfig);
    super(server);
    this.stopSignals = installStopSignalHandlers(
      this.app,
      () => this.runningCommand,
    );
  }

  /**
   * Run the command named by `process.argv[2]`. Resolves the command's result,
   * or `false` when startup fails (logged once) or the command was not run.
   */
  async run() {
    // An earlier run removed them: add them again for this one.
    const { controller, remove: removeStopSignalHandlers } =
      this.stopSignals ??
      installStopSignalHandlers(this.app, () => this.runningCommand);
    this.stopSignals = null;
    try {
      let result: boolean;
      try {
        await this.server.init({
          isSkipModelInit: true,
          isSkipModelLoading: true,
        });
        // A CLI command connects with `cliOptions` over `options`, key by key.
        // A key set to `undefined` stays here; the connect drops it.
        const mongo = this.app.getConfig('mongo');
        if (mongo.cliOptions) {
          this.app.updateConfig('mongo', {
            options: {
              ...(mongo.options as object),
              ...(mongo.cliOptions as object),
            },
          });
        }
        const command = process.argv[2]?.toLowerCase();
        result = await super.run(command, controller.signal);
      } catch (error) {
        log(this.app, 'error', 'CLI startup failed:', error);
        result = false;
      }
      this.app.events.emit('shutdown');
      return result;
    } finally {
      removeStopSignalHandlers();
    }
  }
}

export default Cli;
