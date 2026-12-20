import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterEach, describe, it, mock } from 'node:test';
import mongoose, { type Schema } from 'mongoose';
import Transport from 'winston-transport';
import folderConfig from './folderConfig.ts';
import {
  appInstance,
  resetAppInstance,
  setAppInstance,
} from './helpers/appInstance.ts';
import AbstractCommand from './modules/AbstractCommand.ts';
import BaseCli from './modules/BaseCli.ts';
import { BaseModel } from './modules/BaseModel.ts';
import Server from './server.ts';
import {
  assertCalledTimes,
  assertCalledWith,
  assertHasProperty,
  assertNthCalledWith,
  assertThrowsLike,
} from './tests/assertions.ts';
import { stubMongooseConnect } from './tests/fixtures/mongooseConnectStub.ts';
import { mockImplementation, mockResolvedValue } from './tests/mocks.ts';
import { serverInstance } from './tests/testHelpers.ts';

/**
 * `getModel` / `getConfig` are the two lookups every consumer uses. These pin
 * their DX-safety guards on the already-initialized app: the low-level server
 * lookup still warns and returns a safe empty value for an unknown runtime
 * name, while the app's explicit dynamic API throws instead of returning a
 * `false | Model` union. A plural name nudges toward the singular convention.
 */
describe('Server lookups — DX guards', () => {
  it('getModel warns and returns false for an unknown model', () => {
    const warn = mockImplementation(
      mock.method(appInstance.logger, 'warn'),
      () => appInstance.logger,
    );
    assert.strictEqual(serverInstance.getModel('NoSuchModel'), false);
    assertCalledTimes(warn, 1);
    warn.mock.restore();
  });

  it('getModel warns about a plural model name', () => {
    const warn = mockImplementation(
      mock.method(appInstance.logger, 'warn'),
      () => appInstance.logger,
    );
    serverInstance.getModel('Users'); // plural → nudge + (also unknown) → false
    assert.strictEqual(
      warn.mock.calls.some(({ arguments: [message] }) =>
        String(message).includes('plural'),
      ),
      true,
    );
    warn.mock.restore();
  });

  it('getModel returns a real model for a known name', () => {
    assert.ok(appInstance.getModel('User'));
  });

  // Must stay the first `getModel('UserOld')` call in this file.
  it('getModel warns once that UserOld is deprecated, at its first use', async () => {
    const codes: Array<string | undefined> = [];
    const handler = (warning: Error & { code?: string }) =>
      codes.push(warning.code);
    process.on('warning', handler);
    try {
      assert.ok(appInstance.getModel('UserOld'));
      assert.ok(appInstance.getModel('UserOld'));
      // process.emitWarning fires on the next tick — let it flush.
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('warning', handler);
    }
    assert.strictEqual(
      codes.filter((code) => code === 'ASF_DEP_USEROLD').length,
      1,
    );
  });

  it('getModelOrThrow returns a real model for a known name', () => {
    assert.strictEqual(
      appInstance.getModelOrThrow('User'),
      appInstance.getModel('User'),
    );
  });

  it('getModelOrThrow throws for an unknown runtime name', () => {
    const warn = mockImplementation(
      mock.method(appInstance.logger, 'warn'),
      () => appInstance.logger,
    );
    assertThrowsLike(
      () => appInstance.getModelOrThrow('NoSuchModel'),
      "Model 'NoSuchModel' is not available",
    );
    assertCalledTimes(warn, 1);
    warn.mock.restore();
  });

  it('getConfig warns and returns {} for an unknown config', () => {
    const warn = mockImplementation(
      mock.method(appInstance.logger, 'warn'),
      () => appInstance.logger,
    );
    assert.deepStrictEqual(appInstance.getConfig('noSuchConfig'), {});
    assertCalledTimes(warn, 1);
    warn.mock.restore();
  });

  it('getConfig returns the cached config for a known name', () => {
    assertHasProperty(appInstance.getConfig('auth'), 'hashRounds');
  });

  it('fails clearly when config/model lookups happen before init', () => {
    const original = appInstance;
    resetAppInstance();
    try {
      const server = new Server(folderConfig);
      const error = mockImplementation(
        mock.method(console, 'error'),
        () => undefined,
      );
      try {
        assert.strictEqual(server.getModel('Uninitialized'), false);
        assertThrowsLike(
          () => server.getModelOrThrow('Uninitialized'),
          "Model 'Uninitialized' is not available",
        );
        assertCalledTimes(error, 2);
        assertCalledWith(
          error,
          '[Framework] You should call Server.init() before using getModel',
        );
      } finally {
        error.mock.restore();
      }
      assertThrowsLike(
        () => server.getConfig('missing'),
        'You should call Server.init() before using getConfig',
      );
    } finally {
      resetAppInstance();
      setAppInstance(original);
    }
  });
});

describe('Server.runCliCommand', () => {
  it('lazily creates one CLI and delegates subsequent commands to it', async () => {
    const run = mockResolvedValue(mock.method(BaseCli.prototype, 'run'), true);
    serverInstance.cli = null;
    try {
      await assert.strictEqual(
        await serverInstance.runCliCommand('first'),
        true,
      );
      // `serverInstance.cli = null` above narrows the property to `null` for
      // the rest of this block, so read it back through its declared type and
      // let the runtime guard below do the narrowing.
      const readCli = (): BaseCli | null => serverInstance.cli;
      const cli = readCli();
      await assert.strictEqual(
        await serverInstance.runCliCommand('second'),
        true,
      );

      assert.ok(cli);
      assert.ok(cli instanceof BaseCli);
      assert.strictEqual(serverInstance.cli, cli);
      assertNthCalledWith(run, 1, 'first');
      assertNthCalledWith(run, 2, 'second');
    } finally {
      run.mock.restore();
      serverInstance.cli = null;
    }
  });
});

/**
 * Both `folderConfig`'s defaults and `app.frameworkFolder` derive filesystem
 * paths from `import.meta.url`. They must decode the URL (`fileURLToPath`), not
 * read `.pathname` — the latter leaves percent-encoding in place, so a checkout
 * under a directory with a space yields `%20`-laden paths that miss on disk.
 * These pin real, on-disk paths free of any `%` so the encoded form can't return.
 */
describe('Filesystem paths from import.meta.url are decoded, not percent-encoded', () => {
  it('folderConfig folders exist on disk and are not percent-encoded', () => {
    for (const folder of Object.values(folderConfig.folders)) {
      assert.ok(!folder.includes('%'));
      assert.strictEqual(existsSync(folder), true);
    }
  });

  it('app.frameworkFolder exists on disk and is not percent-encoded', () => {
    assert.ok(!appInstance.frameworkFolder.includes('%'));
    assert.strictEqual(existsSync(appInstance.frameworkFolder), true);
  });
});

/**
 * A second `Server` on the framework config, for the Mongo connect: its models
 * are dropped (the test server owns them), its logger is silenced and its
 * `error` calls are recorded.
 */
const freshServer = async (mongo: Record<string, unknown>) => {
  const original = appInstance;
  resetAppInstance();
  const server = new Server(folderConfig);
  resetAppInstance();
  setAppInstance(original);
  const quiet = (['log', 'time', 'timeEnd'] as const).map((method) =>
    mockImplementation(mock.method(console, method), () => {}),
  );
  try {
    await server.init({ isSkipModelInit: true });
  } finally {
    for (const q of quiet) {
      q.mock.restore();
    }
  }
  server.cache.modelConstructors.clear();
  server.app.updateConfig('mongo', {
    connectionString: 'mongodb://127.0.0.1:1/fresh-server',
    ...mongo,
  });
  const { logger } = server.app;
  for (const level of ['warn', 'info', 'verbose', 'debug'] as const) {
    mockImplementation(mock.method(logger, level), () => logger);
  }
  const errors = mockImplementation(mock.method(logger, 'error'), () => logger);
  return { server, errors };
};

/** Wait (at most ~1s) until `done()` holds. */
const settle = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

describe('Server — Mongo connect options', () => {
  const originalAppName = process.env.MONGO_APP_NAME;
  let stub: ReturnType<typeof stubMongooseConnect> | undefined;

  afterEach(() => {
    stub?.restore();
    stub = undefined;
    if (originalAppName === undefined) {
      delete process.env.MONGO_APP_NAME;
    } else {
      process.env.MONGO_APP_NAME = originalAppName;
    }
    mock.restoreAll();
  });

  /** Connect a fresh server the way the HTTP server does and return the options. */
  const connectOptions = async (mongo: Record<string, unknown>) => {
    const { server } = await freshServer(mongo);
    stub = stubMongooseConnect();
    await server.initAllModels();
    await settle(() => stub?.calls.length === 1);
    assert.strictEqual(stub.calls.length, 1);
    assert.strictEqual(stub.calls[0].uri, 'mongodb://127.0.0.1:1/fresh-server');
    return stub.calls[0].options;
  };

  it('passes options to mongoose.connect and leaves cliOptions to the CLI', async () => {
    delete process.env.MONGO_APP_NAME;
    const options = await connectOptions({
      options: { socketTimeoutMS: 30_000, maxPoolSize: 5 },
      cliOptions: { socketTimeoutMS: 0 },
    });
    assert.deepStrictEqual(options, {
      socketTimeoutMS: 30_000,
      maxPoolSize: 5,
    });
  });

  it('connects with no options when the config has none', async () => {
    delete process.env.MONGO_APP_NAME;
    assert.deepStrictEqual(await connectOptions({ options: undefined }), {});
  });

  it('passes falsy values unchanged and drops keys set to undefined', async () => {
    delete process.env.MONGO_APP_NAME;
    const options = await connectOptions({
      options: {
        socketTimeoutMS: 0,
        retryWrites: false,
        maxPoolSize: undefined,
      },
    });
    assert.deepStrictEqual(options, { socketTimeoutMS: 0, retryWrites: false });
    assert.ok(!('maxPoolSize' in options));
  });

  it('prefers an appName from options over MONGO_APP_NAME', async () => {
    process.env.MONGO_APP_NAME = 'from-env';
    assert.deepStrictEqual(
      await connectOptions({ options: { appName: 'from-options' } }),
      { appName: 'from-options' },
    );
  });

  it('uses MONGO_APP_NAME when options have no appName, if it is short enough', async () => {
    process.env.MONGO_APP_NAME = 'from-env';
    assert.deepStrictEqual(await connectOptions({ options: {} }), {
      appName: 'from-env',
    });
    stub?.restore();

    process.env.MONGO_APP_NAME = 'x'.repeat(64);
    assert.deepStrictEqual(await connectOptions({ options: {} }), {});
  });

  it('leaves appName to the connection string when options set it to undefined', async () => {
    process.env.MONGO_APP_NAME = 'from-env';
    const options = await connectOptions({ options: { appName: undefined } });
    assert.deepStrictEqual(options, {});
    assert.ok(!('appName' in options));
  });
});

/**
 * An app may call `server.init()` itself, configure logging, then run the CLI:
 * the second `init()` returns early, and loggers are built on first use.
 */
describe('Server.init and the logger — set up before the CLI runs', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  const newServer = () => {
    const original = appInstance;
    resetAppInstance();
    const server = new Server(folderConfig);
    resetAppInstance();
    setAppInstance(original);
    return server;
  };

  const labels = (m: { mock: { calls: { arguments: unknown[] }[] } }) =>
    m.mock.calls.map((call) => String(call.arguments[0]));

  it('initializes once when init() is called twice', async () => {
    const server = newServer();
    const log = mockImplementation(mock.method(console, 'log'), () => {});
    mockImplementation(mock.method(console, 'time'), () => {});
    mockImplementation(mock.method(console, 'timeEnd'), () => {});
    const options = { isSkipModelInit: true, isSkipModelLoading: true };

    await assert.strictEqual(await server.init(options), true);
    server.app.updateConfig('mongo', { connectionString: 'set-after-init' });
    await assert.strictEqual(await server.init(options), true);

    assert.strictEqual(
      labels(log).filter((l) => l === 'Server init...').length,
      1,
    );
    // Not reloaded by the second call.
    assert.strictEqual(
      server.app.getConfig('mongo').connectionString,
      'set-after-init',
    );
  });

  it('builds the app logger on first use, not in init(), and caches it', async () => {
    const server = newServer();
    mockImplementation(mock.method(console, 'log'), () => {});
    mockImplementation(mock.method(console, 'timeEnd'), () => {});
    const time = mockImplementation(mock.method(console, 'time'), () => {});
    const created = () =>
      labels(time).filter((l) => l.startsWith('Creating real logger')).length;

    await server.init({ isSkipModelInit: true, isSkipModelLoading: true });
    assert.strictEqual(created(), 0);

    const logger = server.app.logger;
    assert.strictEqual(server.app.logger, logger);
    assert.strictEqual(server.getLogger(), logger);
    assert.strictEqual(created(), 1);
  });

  it('creates a command logger as a child on first use', async () => {
    const server = newServer();
    for (const method of ['log', 'time', 'timeEnd'] as const) {
      mockImplementation(mock.method(console, method), () => {});
    }
    await server.init({ isSkipModelInit: true, isSkipModelLoading: true });
    const child = mock.method(server.app.logger, 'child');

    const command = new AbstractCommand(server.app, {}, {});
    assertCalledTimes(child, 0);

    const commandLogger = command.logger;
    assert.strictEqual(command.logger, commandLogger);
    assertCalledTimes(child, 1);
    assertCalledWith(child, { label: 'commandAbstractCommand' });
  });
});

describe('Server — one report for a failed Mongo connection', () => {
  let stub: ReturnType<typeof stubMongooseConnect> | undefined;

  afterEach(() => {
    stub?.restore();
    stub = undefined;
    mock.restoreAll();
  });

  it('logs the failure once when nobody waits for the connection (HTTP)', async () => {
    const { server, errors } = await freshServer({});
    stub = stubMongooseConnect({ reject: new Error('stub: connect refused') });

    await server.initAllModels();
    await settle(() => errors.mock.callCount() > 0);
    await new Promise((resolve) => setTimeout(resolve, 20));

    assertCalledTimes(errors, 1);
    assert.match(
      String(errors.mock.calls[0].arguments[0]),
      /Can't install mongodb connection/,
    );
  });

  it('rejects without logging when the caller waits for the connection (CLI)', async () => {
    const { server, errors } = await freshServer({});
    const failure = new Error('stub: connect refused');
    stub = stubMongooseConnect({ reject: failure });

    await assert.rejects(
      server.initAllModels({ waitForConnection: true }),
      failure,
    );

    assertCalledTimes(errors, 0);
  });
});

describe('Server — model index initialization errors', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  const uniqueName = (prefix: string) =>
    `${prefix}${randomUUID().replaceAll('-', '')}`;

  /** A 60-second TTL index on `indexedValue`. */
  const ttlSchema = { indexedValue: { type: Date, expires: 60 } } as const;

  /** Pre-create `indexedValue_1` with a different TTL, so a build conflicts. */
  const seedConflictingIndex = async (collectionName: string) => {
    const db = mongoose.connection.db;
    assert.ok(db);
    await db
      .collection(collectionName)
      .createIndex({ indexedValue: 1 }, { expireAfterSeconds: 120 });
  };

  const registerModel = (
    server: Server,
    modelName: string,
    ModelConstructor: typeof BaseModel,
  ) => {
    Object.defineProperty(ModelConstructor, 'name', { value: modelName });
    server.cache.modelConstructors.clear();
    server.cache.modelConstructors.set(modelName, ModelConstructor);
  };

  /**
   * A fresh server whose real logger writes error-level records to `records`,
   * plus the unhandled rejections seen meanwhile. Call `stop()` when done.
   */
  const captureErrors = async () => {
    const { server, errors } = await freshServer({});
    errors.mock.restore();
    const records: Record<string, unknown>[] = [];
    class CaptureTransport extends Transport {
      override log(info: Record<string, unknown>, next: () => void) {
        records.push(info);
        next();
      }
    }
    const capture = new CaptureTransport({ level: 'error' });
    server.app.logger.clear();
    server.app.logger.add(capture);
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandledRejection);
    const stop = () => {
      server.app.logger.remove(capture);
      process.off('unhandledRejection', onUnhandledRejection);
    };
    return { server, records, unhandledRejections, stop };
  };

  /** Wait for the first record, then a little longer to catch a second one. */
  const settleRecords = async (records: unknown[]) => {
    await settle(() => records.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 50));
  };

  it('logs one model-specific error when a declared index conflicts', async () => {
    const { server, records, unhandledRejections, stop } =
      await captureErrors();
    const modelName = uniqueName('IndexConflict');
    const collectionName = uniqueName('index_conflict_');

    try {
      await seedConflictingIndex(collectionName);
      registerModel(
        server,
        modelName,
        class extends BaseModel {
          static get modelSchema() {
            return ttlSchema;
          }

          static get schemaOptions() {
            return { collection: collectionName, autoIndex: true } as const;
          }
        },
      );
      await server.initAllModels();
      await settleRecords(records);

      assert.equal(records.length, 1);
      assert.equal(records[0].level, 'error');
      assert.equal(records[0].code, 85);
      assert.match(String(records[0].message), new RegExp(`'${modelName}'`));
      assert.match(String(records[0].message), /indexedValue/);
      assert.match(String(records[0].message), /expireAfterSeconds/);
      assert.deepStrictEqual(unhandledRejections, []);
    } finally {
      stop();
      mongoose.deleteModel(modelName);
      await mongoose.connection.db?.dropCollection(collectionName);
    }
  });

  it("emits the schema 'init' event once per registered model", async () => {
    const { server } = await freshServer({});
    const modelName = uniqueName('IndexInitOnce');
    const initializedModels: unknown[] = [];

    try {
      registerModel(
        server,
        modelName,
        class extends BaseModel {
          static get modelSchema() {
            return { label: String } as const;
          }

          static override initHooks(schema: Schema) {
            schema.on('init', (model: unknown) => {
              initializedModels.push(model);
            });
          }
        },
      );
      await server.initAllModels();
      await new Promise((resolve) => setTimeout(resolve, 20));

      assert.equal(initializedModels.length, 1);
      assert.equal(initializedModels[0], mongoose.models[modelName]);
    } finally {
      mongoose.deleteModel(modelName);
    }
  });

  it('logs one error under the discriminator name when its index conflicts', async () => {
    const { server, records, unhandledRejections, stop } =
      await captureErrors();
    const modelName = uniqueName('IndexBase');
    const discriminatorName = uniqueName('IndexChild');
    const collectionName = uniqueName('index_discriminator_');

    try {
      await seedConflictingIndex(collectionName);
      registerModel(
        server,
        modelName,
        class extends BaseModel {
          static get modelSchema() {
            return { label: String } as const;
          }

          static get schemaOptions() {
            return { collection: collectionName, autoIndex: true } as const;
          }

          static override initHooks(schema: Schema) {
            schema.discriminator(
              discriminatorName,
              new mongoose.Schema(ttlSchema),
            );
          }
        },
      );
      await server.initAllModels();
      assert.ok(
        mongoose.models[modelName]?.discriminators?.[discriminatorName],
      );
      await settleRecords(records);

      assert.equal(records.length, 1);
      assert.equal(records[0].level, 'error');
      assert.match(
        String(records[0].message),
        new RegExp(`'${discriminatorName}'`),
      );
      assert.doesNotMatch(String(records[0].message), new RegExp(modelName));
      assert.match(String(records[0].message), /indexedValue/);
      assert.deepStrictEqual(unhandledRejections, []);
    } finally {
      stop();
      mongoose.deleteModel(discriminatorName);
      mongoose.deleteModel(modelName);
      await mongoose.connection.db?.dropCollection(collectionName);
    }
  });

  it('does not build or report indexes when autoIndex is off', async () => {
    const { server, errors } = await freshServer({});
    const modelName = uniqueName('IndexAutoIndexOff');
    const collectionName = uniqueName('index_auto_off_');

    try {
      await seedConflictingIndex(collectionName);
      registerModel(
        server,
        modelName,
        class extends BaseModel {
          static get modelSchema() {
            return ttlSchema;
          }

          static get schemaOptions() {
            return { collection: collectionName, autoIndex: false } as const;
          }
        },
      );
      await server.initAllModels();
      const model = mongoose.models[modelName];
      assert.ok(model);
      // The documented wait for the (here skipped) index build.
      await model.init();
      assertCalledTimes(errors, 0);
    } finally {
      mongoose.deleteModel(modelName);
      await mongoose.connection.db?.dropCollection(collectionName);
    }
  });
});
