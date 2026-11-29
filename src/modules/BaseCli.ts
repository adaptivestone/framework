import path from 'node:path';
import * as url from 'node:url';
import type { ParseArgsOptionDescriptor } from 'node:util';
import { parseArgs } from 'node:util';
import type AbstractCommand from '../modules/AbstractCommand.ts';
import type Server from '../server.ts';
import Base from './Base.ts';

export interface ParseArgsOptionsConfigExtended
  extends ParseArgsOptionDescriptor {
  /**
   * A description of the option.
   */
  description?: string;

  /**
   * Is it required?
   */
  required?: boolean;

  /**
   * Mark a secret option so BaseCli substitutes `[REDACTED]` before composing
   * Mongo's connection diagnostic name. Boolean flags remain visible.
   */
  sensitive?: boolean;
}

class Cli extends Base {
  server: Server;
  commands: Record<string, string>;

  /** The command whose `run()` is in progress; `null` before and after it. */
  protected runningCommand: typeof AbstractCommand | null = null;

  constructor(server: Server) {
    super(server.app);
    this.server = server;
    this.commands = {};
  }

  async loadCommands(): Promise<boolean> {
    if (Object.keys(this.commands).length) {
      return true;
    }
    console.info('Loading commands...');
    console.time('Loading commands. Time');
    const dirname = url.fileURLToPath(new URL('.', import.meta.url));
    const commandsToLoad = await this.getFilesPathWithInheritance(
      path.join(dirname, '../commands'),
      this.server.app.foldersConfig.commands,
      true,
    );
    for (const com of commandsToLoad) {
      if (com.file.endsWith('.js') || com.file.endsWith('.ts')) {
        const c = com.file.replace(/\.[jt]s$/, ''); // strip only the extension suffix
        if (this.commands[c.toLowerCase()]) {
          this.logger?.warn(
            `Command ${c.toLowerCase()} already exists with full path ${this.commands[c.toLowerCase()]}. Possible problems - you have two commands with "ts" and "js" extensions. Skipping...`,
          );
          continue;
        }
        this.commands[c.toLowerCase()] = com.path;
      }
    }
    console.timeEnd('Loading commands. Time');
    console.log(' ');

    return true;
  }

  async printCommandTable() {
    const commands = Object.keys(this.commands).sort();
    const maxLength = commands.reduce((max, c) => Math.max(max, c.length), 0);
    console.log('Available commands:');
    const commandsClasses = [];
    for (const c of commands) {
      commandsClasses.push(import(this.commands[c]));
    }
    const commandsClassesLoaded: Array<
      Record<'default', typeof AbstractCommand>
    > = await Promise.all(commandsClasses);
    for (const [key, c] of Object.entries(commands)) {
      console.log(
        ` \x1b[36m${c.padEnd(maxLength)}\x1b[0m - ${commandsClassesLoaded[+key].default.description}`,
      );
    }
    console.log(
      '\nUsage (use one of option): \n node cli.ts <command> [options] \n npm run cli <command>  -- [options]',
    );
  }

  static showHelp(
    Command: typeof AbstractCommand,
    finalArguments: Record<string, ParseArgsOptionsConfigExtended>,
  ) {
    console.log(`\n\x1b[32m${Command.description}\x1b[0m`);
    let output = '';

    Object.entries(finalArguments).forEach(([key, opt]) => {
      const outputLocal = [];
      outputLocal.push(`\n\x1b[36m  --${key} \x1b[0m`);
      if (opt.type !== 'boolean') {
        outputLocal.push(`<${opt.type}>`);
      }
      if (opt.required) {
        outputLocal.push('(required)');
      }
      outputLocal.push(`\n      \x1b[2m${opt.description}`);
      if (opt.default !== undefined) {
        outputLocal.push(` (default: ${opt.default})`);
      }
      outputLocal.push('\x1b[0m');
      output += outputLocal.join(' ');
    });

    console.log(output);
  }

  /**
   * Run a command by name. `signal`, when given, becomes the command's
   * `this.signal`.
   */
  async run(command: string, signal?: AbortSignal) {
    await this.loadCommands();

    if (!command) {
      console.log('Please provide command name');
      await this.printCommandTable();
      return false;
    }

    if (!this.commands[command]) {
      console.log(`Command ${command} not found `);
      await this.printCommandTable();
      return false;
    }
    console.info(`Running command: '${command}'`);
    const commandModule: { default: typeof AbstractCommand } = await import(
      this.commands[command]
    );
    const Command: typeof AbstractCommand = commandModule.default;

    const defaultArgs: Record<string, ParseArgsOptionsConfigExtended> = {
      help: {
        type: 'boolean',
        description: 'Show help',
      },
    };

    const finalArguments = {
      ...Command.commandArguments,
      ...defaultArgs,
    };

    let parsedArgs: ReturnType<typeof parseArgs>;
    try {
      parsedArgs = parseArgs({
        args: process.argv.slice(3), // remove command name
        options: finalArguments,
        tokens: true,
        allowNegative: true,
      });
    } catch (e) {
      // strict parseArgs throws on an unknown flag — show usage instead of an
      // uncaught crash.
      console.log(`\x1b[31m${e instanceof Error ? e.message : e}\x1b[0m`);
      Cli.showHelp(Command, finalArguments);
      return false;
    }

    if (parsedArgs.values.help) {
      Cli.showHelp(Command, finalArguments);
      return true;
    }

    for (const [key, opt] of Object.entries(finalArguments)) {
      // `=== undefined` so an explicitly-provided falsy value (`--name=""`,
      // `--flag=false`) still satisfies a required check.
      if (opt.required && parsedArgs.values[key] === undefined) {
        console.log(
          `\x1b[31mRequired field not proivded. Please provide "${key}" argument\x1b[0m`,
        );
        Cli.showHelp(Command, finalArguments);
        return false;
      }
    }

    if (Command.isShouldGetModelPaths) {
      console.info(
        `Command ${command} isShouldGetModelPaths called. We are loading model paths`,
      );
      await this.server.getModelFilesPathsWithInheritance();
    }

    if (Command.isShouldInitModels) {
      console.info(
        `Command ${command} isShouldInitModels called. If you want to skip loading and init models, please set isShouldInitModels to false in your command`,
      );
      // Only set when the operator hasn't — don't clobber a user-provided value.
      if (!process.env.MONGO_APP_NAME) {
        const connectionArgs = Object.fromEntries(
          Object.entries(parsedArgs.values).map(([key, value]) => {
            const option = finalArguments[key];
            return [
              key,
              option?.sensitive && option.type !== 'boolean'
                ? '[REDACTED]'
                : value,
            ];
          }),
        );
        process.env.MONGO_APP_NAME = Command.getMongoConnectionName(
          command,
          connectionArgs,
        );
      }
      await this.server.initAllModels({ waitForConnection: true });
    } else {
      console.info(`Command ${command} NOT need to isShouldInitModels`);
    }

    const c = new Command(this.app, this.commands, parsedArgs.values);
    if (signal) {
      c.signal = signal;
    }

    // Startup ends and the command starts here.
    this.runningCommand = Command;
    try {
      // A thrown command is one more `false` path (like not-found / bad-args)
      // so the entry can exit non-zero. Don't rethrow: a rejection is reserved
      // for boot/infra failures, not command failures.
      return await c.run().catch((e: { stack: unknown }) => {
        this.logger?.error(e.stack);
        return false;
      });
    } finally {
      this.runningCommand = null;
    }
  }

  static get loggerGroup() {
    return 'CLI_';
  }
}

export default Cli;
