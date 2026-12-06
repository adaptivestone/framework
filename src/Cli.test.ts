import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { afterEach, describe, it, mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import Transport from 'winston-transport';
import Cli from './Cli.ts';
import folderConfig from './folderConfig.ts';
import {
  appInstance,
  resetAppInstance,
  setAppInstance,
} from './helpers/appInstance.ts';
import Server from './server.ts';
import { assertCalledTimes, assertMatchObject } from './tests/assertions.ts';
import {
  receivedArgs,
  resetArgsCommand,
  runCount,
} from './tests/fixtures/commands/ArgsCommand.ts';
import { stubMongooseConnect } from './tests/fixtures/mongooseConnectStub.ts';
import { mockImplementation } from './tests/mocks.ts';

const commandPath = (name: string) =>
  fileURLToPath(
    new URL(`./tests/fixtures/commands/${name}.ts`, import.meta.url),
  );

describe('Cli construction', () => {
  it('creates its server and disables automatic index creation', () => {
    const originalApp = appInstance;
    const originalAutoIndex = mongoose.get('autoIndex');
    resetAppInstance();
    try {
      const cli = new Cli(folderConfig);
      assert.ok(cli.server instanceof Server);
      assert.strictEqual(mongoose.get('autoIndex'), false);
    } finally {
      mongoose.set('autoIndex', originalAutoIndex);
      resetAppInstance();
      setAppInstance(originalApp);
    }
  });
});

/**
 * `Cli.run` must return the actual command result (not a hardcoded `true`) so a
 * failure propagates to the process exit code. Exercised against a controlled
 * context: a stub `server.init` and a throwaway event emitter keep the real
 * `shutdown` emit from tearing down the shared test server, while `super.run`
 * still runs the real fixture command end to end.
 */
describe('Cli.run — returns the command result', () => {
  const originalArgv = process.argv;
  afterEach(() => {
    process.argv = originalArgv;
  });

  const run = (command: string) => {
    const ctx = {
      server: { init: async () => true },
      app: { events: new EventEmitter(), getConfig: () => ({}) },
      loadCommands: async () => true,
      commands: {
        throwcmd: commandPath('ThrowingCommand'),
        okcmd: commandPath('OkCommand'),
      },
    };
    process.argv = ['node', 'cli.ts', command];
    return Cli.prototype.run.call(ctx as unknown as Cli);
  };

  it('resolves false when the command run() rejects', async () => {
    await assert.strictEqual(await run('throwcmd'), false);
  });

  it('resolves true when the command run() succeeds', async () => {
    await assert.strictEqual(await run('okcmd'), true);
  });
});

describe('Cli.run — argument validation', () => {
  const originalArgv = process.argv;

  afterEach(() => {
    process.argv = originalArgv;
    resetArgsCommand();
    mock.restoreAll();
  });

  const run = (args: string[]) => {
    const ctx = {
      server: { init: async () => true },
      app: { events: new EventEmitter(), getConfig: () => ({}) },
      loadCommands: async () => true,
      commands: {
        argscmd: commandPath('ArgsCommand'),
      },
    };
    process.argv = ['node', 'cli.ts', 'argscmd', ...args];
    return Cli.prototype.run.call(ctx as unknown as Cli);
  };

  it('shows help without executing the command', async () => {
    const log = mockImplementation(mock.method(console, 'log'), () => {});

    await assert.strictEqual(await run(['--help']), true);

    assert.strictEqual(runCount, 0);
    assert.ok(
      log.mock.calls
        .flatMap((call) => call.arguments)
        .join('\n')
        .includes('Name to process'),
    );
  });

  it('rejects an unknown option without executing the command', async () => {
    const log = mockImplementation(mock.method(console, 'log'), () => {});

    await assert.strictEqual(await run(['--unknown']), false);

    assert.strictEqual(runCount, 0);
    assert.ok(
      log.mock.calls
        .flatMap((call) => call.arguments)
        .join('\n')
        .includes('Unknown option'),
    );
  });

  it('rejects a missing required option without executing the command', async () => {
    const log = mockImplementation(mock.method(console, 'log'), () => {});

    await assert.strictEqual(await run([]), false);

    assert.strictEqual(runCount, 0);
    assert.ok(
      log.mock.calls
        .flatMap((call) => call.arguments)
        .join('\n')
        .includes('Please provide "name" argument'),
    );
  });

  it('accepts an explicitly empty required string', async () => {
    mockImplementation(mock.method(console, 'log'), () => {});

    await assert.strictEqual(await run(['--name=']), true);

    assert.strictEqual(runCount, 1);
    assertMatchObject(receivedArgs, { name: '', mode: 'safe' });
  });
});

/**
 * A startup failure (config, command import, models, the Mongo connection) is
 * reported once, by `Cli.run`, which then resolves `false` so the entry exits 1
 * without printing it again.
 */
describe('Cli.run — one report for a startup failure', () => {
  const originalArgv = process.argv;
  afterEach(() => {
    process.argv = originalArgv;
    mock.restoreAll();
  });

  const run = (app: object, init: () => Promise<boolean>) => {
    const events = new EventEmitter();
    const shutdown = mock.fn();
    events.on('shutdown', shutdown);
    const ctx = {
      server: { init },
      // Assigned onto `app`, not spread: spreading would call its getters.
      app: Object.assign(app, { events, getConfig: () => ({}) }),
      loadCommands: async () => true,
      commands: { okcmd: commandPath('OkCommand') },
    };
    process.argv = ['node', 'cli.ts', 'okcmd'];
    return {
      shutdown,
      result: Cli.prototype.run.call(ctx as unknown as Cli),
    };
  };

  it('logs the failure once through the app logger, emits shutdown and resolves false', async () => {
    const failure = new Error('stub: init failed');
    const error = mock.fn();
    const consoleError = mockImplementation(
      mock.method(console, 'error'),
      () => {},
    );
    const { result, shutdown } = run({ logger: { error } }, async () => {
      throw failure;
    });

    await assert.strictEqual(await result, false);

    assertCalledTimes(error, 1);
    assert.strictEqual(error.mock.calls[0].arguments[1], failure);
    assertCalledTimes(consoleError, 0);
    assertCalledTimes(shutdown, 1);
  });

  it('falls back to console.error when the logger is not available', async () => {
    const failure = new Error('stub: config failed to load');
    const consoleError = mockImplementation(
      mock.method(console, 'error'),
      () => {},
    );
    const app = {
      get logger(): never {
        throw new Error('You should call Server.init() before using getConfig');
      },
    };
    const { result, shutdown } = run(app, async () => {
      throw failure;
    });

    await assert.strictEqual(await result, false);

    assertCalledTimes(consoleError, 1);
    assert.ok(consoleError.mock.calls[0].arguments.includes(failure));
    assertCalledTimes(shutdown, 1);
  });
});

/** A `Cli` with its own server, leaving the test server as the app instance. */
const freshCli = () => {
  const originalApp = appInstance;
  const originalAutoIndex = mongoose.get('autoIndex');
  resetAppInstance();
  try {
    return new Cli(folderConfig);
  } finally {
    resetAppInstance();
    setAppInstance(originalApp);
    mongoose.set('autoIndex', originalAutoIndex);
  }
};

/**
 * End to end on a fresh `Cli` with a model command: the CLI connects with
 * `cliOptions` over `options`, and a failed connection is reported once.
 */
describe('Cli.run — Mongo cliOptions and a failed connection', () => {
  const originalArgv = process.argv;
  const originalAppName = process.env.MONGO_APP_NAME;
  let stub: ReturnType<typeof stubMongooseConnect> | undefined;

  afterEach(() => {
    stub?.restore();
    stub = undefined;
    process.argv = originalArgv;
    if (originalAppName === undefined) {
      delete process.env.MONGO_APP_NAME;
    } else {
      process.env.MONGO_APP_NAME = originalAppName;
    }
    mock.restoreAll();
  });

  it('connects with cliOptions over options and logs the failure once', async () => {
    const cli = freshCli();
    for (const method of ['log', 'info', 'time', 'timeEnd'] as const) {
      mockImplementation(mock.method(console, method), () => {});
    }
    const consoleError = mockImplementation(
      mock.method(console, 'error'),
      () => {},
    );
    const errors = mock.fn();
    const { server } = cli;
    const init = server.init.bind(server);
    mockImplementation(mock.method(server, 'init'), async () => {
      await init({ isSkipModelInit: true });
      // The test server owns the models; this one only connects.
      server.cache.modelConstructors.clear();
      server.app.updateConfig('mongo', {
        connectionString: 'mongodb://127.0.0.1:1/cli-options',
        options: {
          socketTimeoutMS: 30_000,
          maxPoolSize: 5,
          serverSelectionTimeoutMS: 5_000,
        },
        // `undefined` drops the option, so the connection string decides.
        cliOptions: { socketTimeoutMS: 0, serverSelectionTimeoutMS: undefined },
      });
      const { logger } = server.app;
      for (const level of ['warn', 'info', 'verbose', 'debug'] as const) {
        mockImplementation(mock.method(logger, level), () => logger);
      }
      mockImplementation(mock.method(logger, 'error'), errors);
      return true;
    });
    const shutdown = mock.fn();
    cli.app.events.on('shutdown', shutdown);
    cli.commands = { modelcmd: commandPath('ModelCommand') };
    process.argv = ['node', 'cli.ts', 'modelcmd'];
    delete process.env.MONGO_APP_NAME;
    const failure = new Error('stub: connect refused');
    stub = stubMongooseConnect({ reject: failure });

    await assert.strictEqual(await cli.run(), false);

    assert.strictEqual(stub.calls.length, 1);
    assert.deepStrictEqual(stub.calls[0].options, {
      socketTimeoutMS: 0,
      maxPoolSize: 5,
      appName: 'CLI: modelcmd {}',
    });
    assert.ok(!('serverSelectionTimeoutMS' in stub.calls[0].options));
    assertCalledTimes(errors, 1);
    assert.strictEqual(errors.mock.calls[0].arguments[1], failure);
    assertCalledTimes(consoleError, 0);
    assertCalledTimes(shutdown, 1);
  });
});

// Collects log entries written through the app logger.
class CaptureTransport extends Transport {
  sink: string[];
  constructor(sink: string[]) {
    super({ level: 'silly' });
    this.sink = sink;
  }
  log(info: unknown, callback: () => void) {
    this.sink.push(JSON.stringify(info));
    callback();
  }
}

/**
 * An app may call `server.init()` itself and configure logging before
 * `cli.run()`: the CLI does not initialize again and logs through that logger.
 */
describe('Cli.run — after the app called server.init() itself', () => {
  const originalArgv = process.argv;
  afterEach(() => {
    process.argv = originalArgv;
    mock.restoreAll();
  });

  it('does not initialize again and logs through the logger the app set up', async () => {
    const cli = freshCli();
    const log = mockImplementation(mock.method(console, 'log'), () => {});
    for (const method of ['info', 'time', 'timeEnd'] as const) {
      mockImplementation(mock.method(console, method), () => {});
    }
    await cli.server.init({ isSkipModelInit: true, isSkipModelLoading: true });
    const captured: string[] = [];
    cli.app.logger.add(new CaptureTransport(captured));
    cli.commands = { throwcmd: commandPath('ThrowingCommand') };
    process.argv = ['node', 'cli.ts', 'throwcmd'];

    await assert.strictEqual(await cli.run(), false);

    const inits = log.mock.calls.filter(
      (call) => call.arguments[0] === 'Server init...',
    );
    assert.strictEqual(inits.length, 1);
    assert.ok(captured.join('\n').includes('boom from fixture command'));
  });
});

/**
 * Outside tests the stop handlers also cover app code that runs before
 * `cli.run()`: added by the constructor, removed when `run()` ends.
 */
describe('Cli — SIGTERM / SIGINT handlers', () => {
  const originalArgv = process.argv;
  const originalFrameworkTest = process.env.FRAMEWORK_TEST;
  const restoreFrameworkTest = () => {
    if (originalFrameworkTest === undefined) {
      delete process.env.FRAMEWORK_TEST;
    } else {
      process.env.FRAMEWORK_TEST = originalFrameworkTest;
    }
  };
  afterEach(() => {
    restoreFrameworkTest();
    process.argv = originalArgv;
    mock.restoreAll();
  });

  const listeners = () => ({
    SIGTERM: process.listenerCount('SIGTERM'),
    SIGINT: process.listenerCount('SIGINT'),
  });

  it('are added by the constructor, removed when run() ends and added again by a later run()', async () => {
    const before = listeners();
    const added = { SIGTERM: before.SIGTERM + 1, SIGINT: before.SIGINT + 1 };
    const kept = new Set([
      ...process.listeners('SIGTERM'),
      ...process.listeners('SIGINT'),
    ]);
    freshCli();
    assert.deepStrictEqual(listeners(), before);

    let again: Promise<boolean> | undefined;
    try {
      delete process.env.FRAMEWORK_TEST;
      const cli = freshCli();
      restoreFrameworkTest();
      assert.deepStrictEqual(listeners(), added);

      for (const method of ['log', 'info'] as const) {
        mockImplementation(mock.method(console, method), () => {});
      }
      mockImplementation(mock.method(cli.server, 'init'), async () => true);
      mockImplementation(mock.method(cli.app, 'getConfig'), () => ({}));
      cli.commands = { okcmd: commandPath('OkCommand') };
      process.argv = ['node', 'cli.ts', 'okcmd'];

      await assert.strictEqual(await cli.run(), true);
      assert.deepStrictEqual(listeners(), before);

      delete process.env.FRAMEWORK_TEST;
      again = cli.run();
      restoreFrameworkTest();
      assert.deepStrictEqual(listeners(), added);
      await assert.strictEqual(await again, true);
      assert.deepStrictEqual(listeners(), before);
    } finally {
      // A failed assertion must not leave real stop handlers in the worker.
      restoreFrameworkTest();
      await again?.catch(() => {});
      for (const signal of ['SIGTERM', 'SIGINT'] as const) {
        for (const listener of process.listeners(signal)) {
          if (!kept.has(listener)) {
            process.off(signal, listener);
          }
        }
      }
    }
  });
});
