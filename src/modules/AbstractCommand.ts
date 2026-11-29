import { createHash } from 'node:crypto';
import type { IApp } from '../server.ts';
import Base from './Base.ts';
import type { ParseArgsOptionsConfigExtended } from './BaseCli.ts';

type TypeMap = {
  string: string;
  boolean: boolean;
};

export type CommandArgumentToTypes<
  T extends Record<string, ParseArgsOptionsConfigExtended>,
> = {
  [K in keyof T as T[K] extends { required: true } | { default: never }
    ? K
    : never]-?: TypeMap[T[K]['type']];
} & {
  [K in keyof T as T[K] extends { required: true } | { default: never }
    ? never
    : K]?: TypeMap[T[K]['type']];
};

class AbstractCommand extends Base {
  commands: Record<string, string>;

  args: Record<string, unknown>;

  /**
   * Aborted on the first SIGTERM or SIGINT while the command runs from the
   * CLI, if the command sets {@link AbstractCommand.stopGracePeriodMs}.
   * Never aborted otherwise. Check it between batches, or pass it to calls
   * that accept a signal.
   */
  signal: AbortSignal = new AbortController().signal;

  constructor(
    app: IApp,
    commands: Record<string, string>,
    args: Record<string, unknown>,
  ) {
    super(app);
    this.args = args;
    this.commands = commands;
  }

  static get description() {
    return 'Command description. PLEASE PROVIDE IT';
  }

  /**
   * If true, then this command will load models and init mongo connection
   */
  static isShouldInitModels = true;

  /**
   * If true, then this command will get model paths with inheritance
   */
  static isShouldGetModelPaths = true;

  /**
   * Milliseconds the command gets to stop after SIGTERM or SIGINT.
   * `0` (default): the CLI exits at once with 128 + the signal number (143 or
   * 130). Above `0`: `this.signal` is aborted and the command's return value
   * sets the exit code; if it is still running when the time is up, or a second
   * signal comes, the CLI exits with 143 or 130. A listener of your own for the
   * signal (`process.on('SIGTERM', …)`) takes over instead.
   */
  static stopGracePeriodMs = 0;

  /**
   * Get mongo connection name
   * @param {String} commandName
   * @param {object} args
   */
  static getMongoConnectionName(
    commandName: string,
    args: Record<string, unknown>,
  ) {
    let name = `CLI: ${commandName} ${JSON.stringify(args)}`;
    // https://github.com/mongodb/specifications/blob/master/source/mongodb-handshake/handshake.md?plain=1#L460
    if (name.length >= 64) {
      // Kept well under Mongo's 128-byte appName limit (512-byte total metadata).
      console.warn(
        `CLI: ${commandName} mongo connection name is 64+ chars. Switching to a hash.`,
      );
      const hash = createHash('sha256')
        .update(JSON.stringify(args))
        .digest('hex')
        .substring(0, 32);
      name = `CLI: ${commandName} ${hash}`;
    }
    return name;
  }

  /**
   * You able to add command arguments for parsing there.
   * @see https://nodejs.org/api/util.html#utilparseargsconfig in config.options plus extended with description and required
   */
  static get commandArguments(): Record<
    string,
    ParseArgsOptionsConfigExtended
  > {
    return {};
  }

  /**
   * Entry point to every command. This method should be overridden
   */
  async run(): Promise<boolean> {
    this.logger?.error('You should implement run method');
    return false;
  }

  static get loggerGroup() {
    return 'command';
  }
}

export default AbstractCommand;
