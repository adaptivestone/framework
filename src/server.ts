import cluster from 'node:cluster';
import EventEmitter from 'node:events';
import path from 'node:path';
import { hrtime, loadEnvFile } from 'node:process';
import * as url from 'node:url';

import merge from 'deepmerge';
import type { ConnectOptions } from 'mongoose';
import winston from 'winston';
import type { TLogConfig } from './config/log.ts';
import type ControllerManager from './controllers/index.ts';
import type { TFolderConfig, TFolderConfigFolders } from './folderConfig.ts';
import { setAppInstance } from './helpers/appInstance.ts';
import { getFilesPathWithInheritance } from './helpers/files.ts';
import { consoleLogger } from './helpers/logger.ts';
import type AbstractModel from './modules/AbstractModel.ts';
import type BaseCli from './modules/BaseCli.ts';
import type { BaseModel, TBaseModel } from './modules/BaseModel.ts';
import Cache from './services/cache/Cache.ts';
import type HttpServer from './services/http/HttpServer.ts';
import type { FrameworkRequest } from './services/http/HttpServer.ts';
import type { HttpResponse } from './services/http/responses.ts';
import type { I18n } from './services/i18n/I18n.ts';
import { createRedactFormat } from './services/logging/redaction.ts';

interface AppCache {
  configs: Map<string, unknown>;
  /** Config name → contributing source file paths (default + NODE_ENV-specific).
   * Read by codegen to recover env-only keys from source (`process.env.X` with
   * no default) that the value-based pass can't see. */
  configPaths: Map<string, string[]>;
  /** Config name → framework config file(s) an app config overrides. Read by
   * codegen to type spread keys (`...frameworkAuth`) that are `undefined`
   * at gen time. */
  overriddenConfigPaths: Map<string, string[]>;
  models: Map<string, AppModel>;
  modelConstructors: Map<string, typeof AbstractModel | typeof BaseModel>;
  modelPaths: { path: string; file: string }[];
}

/** Models shipped by the framework and therefore available without codegen. */
export type FrameworkModelName =
  'KeyValue' | 'Lock' | 'Migration' | 'Sequence' | 'User' | 'UserOld';

/**
 * Model type used when a model name is not statically known: a model resolved
 * by runtime name is typed as a BaseModel-shaped Mongoose model. Legacy
 * `AbstractModel`-based models are stored under the same type until v6 removes
 * them.
 *
 * The raw document type is the BaseModel base shape, so writes through a
 * runtime-name model need a typed value, `new Model(...)`, or a cast to the
 * concrete model type: an inline object literal on `create` is checked against
 * that base shape and rejects the model's own fields.
 */
export type AppModel = TBaseModel;

/**
 * Generated application model-name map. `node src/cli.ts generatetypes`
 * augments this interface in `genTypes.d.ts`; it is empty before code
 * generation by design.
 */
// biome-ignore lint/suspicious/noEmptyInterface: codegen augmentation target
export interface AppModelTypes {}

export interface IApp {
  getConfig(configName: string): Record<string, unknown>;
  /**
   * Return a statically known model. Application model names and types are
   * generated into `genTypes.d.ts`; arbitrary strings must use
   * {@link getModelOrThrow}.
   */
  getModel<TModelName extends keyof AppModelTypes>(
    modelName: TModelName,
  ): AppModelTypes[TModelName];
  getModel(modelName: FrameworkModelName): AppModel | false;
  /**
   * Resolve a runtime model name or throw when it is unavailable. Generated
   * model mappings preserve the concrete model type for known names.
   */
  getModelOrThrow<TModelName extends keyof AppModelTypes>(
    modelName: TModelName,
  ): AppModelTypes[TModelName];
  getModelOrThrow(modelName: string): AppModel;
  runCliCommand(commandName: string): Promise<boolean | undefined>;
  updateConfig(
    configName: string,
    config: Record<string, unknown>,
  ): Record<string, unknown>;
  getI18nService(): Promise<I18n>;
  foldersConfig: TFolderConfigFolders;
  events: EventEmitter;
  readonly cache: Cache;
  readonly logger: winston.Logger;
  httpServer: null | HttpServer;
  controllerManager: null | ControllerManager;
  frameworkFolder: string;
  internalFilesCache: AppCache;
}

/**
 * Project HTTP boot hook. Passed to the {@link Server} constructor as the
 * `bootHttp` option; called with the live `app` during `startServer`, after
 * controllers are registered but before the adapter mounts — the seam for
 * app-wide HTTP wiring that doesn't fit a controller (ad-hoc routes via
 * `app.httpServer.routeRegistry.registerRoute(...)`, Express-level middleware,
 * boot setup). HTTP-specific: it needs `httpServer`, which only exists once the
 * server boots (CLI/worker processes never run it). Wired explicitly, not
 * file-discovered — the framework's discovery is folder-based and every folder
 * is already owned (config merges its files, controllers auto-loads its files).
 */
export type BootHttpHook = (app: IApp) => void | Promise<void>;

/**
 * Project response transform. Passed to the {@link Server} constructor as the
 * `transformResponse` option; called synchronously with every response the
 * framework renders (the `HttpResponse` a handler returns, validation and other
 * error responses, the 404 and 405 pages) just before it is written, and
 * returns the response to send: reshape the kinds you care about (typically
 * `json`) and return the others unchanged. A handler that writes to `res`
 * itself bypasses it. If the transform throws or returns anything but an
 * `HttpResponse`, the error is logged and the original response is sent.
 */
export type TransformResponseHook = (
  response: HttpResponse,
  context: { req: FrameworkRequest },
) => HttpResponse;

/** Options accepted by the {@link Server} constructor. */
export interface ServerOptions extends TFolderConfig {
  /**
   * Project HTTP boot hook — see {@link BootHttpHook}.
   */
  bootHttp?: BootHttpHook;
  /**
   * Reshapes every framework-rendered response — see {@link TransformResponseHook}.
   */
  transformResponse?: TransformResponseHook;
}

try {
  loadEnvFile();
} catch {
  console.warn('No env file found. This is ok. But please check youself.');
}

// Process-global guard so signal handlers register at most once even if
// startServer runs more than once in a process (a process runs a single Server,
// but be defensive). Tests skip registration because the runner owns process
// signals and each test file gets an isolated module graph.
let signalHandlersRegistered = false;
const CRASH_SENTRY_FLUSH_TIMEOUT_MS = 2_000;
// Closing sockets takes a round trip, so 3s is generous, and it leaves most of
// the 10s force-exit budget to the HTTP drain and the 'shutdown' teardown.
const BEFORE_SHUTDOWN_TIMEOUT_MS = 3_000;

/**
 * Main framework class.
 */
class Server {
  #realLogger: null | winston.Logger = null;

  #isInited = false;

  #isModelsInited = false;

  #isModelsLoaded = false;

  /**
   * The in-flight (or settled) initial mongoose connection. Kicked off once by
   * `initAllModels`; the HTTP server never blocks on it (requests buffer until
   * ready), but model-using CLI commands await it so their first query doesn't
   * race a not-yet-established connection.
   */
  #mongooseConnectionPromise: null | Promise<void> = null;

  #i18nService?: I18n;

  #i18nServicePromise?: Promise<I18n>;

  /** Model names already nudged about a plural spelling (warned once each). */
  #pluralWarned = new Set<string>();

  /**
   * Set while the framework's auto-loaded `UserOld` is unused: the first
   * `getModel('UserOld')` calls it to emit the deprecation warning.
   */
  #warnUserOldOnUse?: () => void;

  cli: null | BaseCli = null;

  config: TFolderConfig;

  cache: AppCache = {
    configs: new Map<string, unknown>(),
    configPaths: new Map<string, string[]>(),
    overriddenConfigPaths: new Map<string, string[]>(),
    models: new Map<string, AppModel>(),
    modelConstructors: new Map<
      string,
      typeof AbstractModel | typeof BaseModel
    >(),
    modelPaths: [],
  };

  cacheService: null | Cache = null;

  /** Project HTTP boot hook from the constructor options (run in `startServer`). */
  #bootHttp?: BootHttpHook;

  /** Project response transform from the constructor options (given to `HttpServer`). */
  #transformResponse?: TransformResponseHook;

  app: IApp;

  /**
   * Construct new server
   * @param {Object} config main config object
   * @param {Object} config.folders folders config
   * @param {String} config.folders.config path to folder with config files
   * @param {String} config.folders.models path to folder with moidels files
   * @param {String} config.folders.controllers path to folder with controllers files
   * @param {String} config.folders.locales path to folder with locales files
   * @param {String} [config.folders.emails] path to folder with emails files
   * @param {String} config.folders.commands path to folder with commands files
   * @param {String} config.folders.migrations path to folder with migrations files
   */
  constructor(config: ServerOptions) {
    this.config = config;
    this.#bootHttp = config.bootHttp;
    this.#transformResponse = config.transformResponse;
    const that = this;
    this.app = {
      getConfig: this.getConfig.bind(this),
      // Application overloads are added to IApp by generated declarations.
      // Runtime dispatch remains name-based, so bridge the broad implementation
      // to that augmented overload set at this single construction boundary.
      getModel: this.getModel.bind(this) as IApp['getModel'],
      getModelOrThrow: this.getModelOrThrow.bind(
        this,
      ) as IApp['getModelOrThrow'],
      runCliCommand: this.runCliCommand.bind(this),
      updateConfig: this.updateConfig.bind(this),
      getI18nService: this.getI18nService.bind(this),
      foldersConfig: this.config.folders,
      events: new EventEmitter(),
      get cache() {
        return that.getCache();
      },
      get logger() {
        return that.getLogger();
      },
      httpServer: null,
      controllerManager: null,
      frameworkFolder: url.fileURLToPath(new URL('.', import.meta.url)),
      internalFilesCache: that.cache,
    };

    setAppInstance(this.app);
  }

  /**
   * Start server (http  + init all http ralated functions)
   * @param {Function} callbackBefore404 code that should be executed before adding page 404
   */
  async startServer(
    callbackBefore404 = async () => Promise.resolve(),
  ): Promise<void> {
    const [
      { default: HttpServer },
      { default: ControllerManager },
      { formatRouteTree },
    ] = await Promise.all([
      import('./services/http/HttpServer.ts'), // Speed optimisation
      import('./controllers/index.ts'), // Speed optimisation
      import('./services/http/routing/formatTree.ts'),
      this.init(),
    ]);

    this.addErrorHandling();
    this.#assertBootConfig();

    // TODO config
    this.app.httpServer = new HttpServer(this.app, {
      transformResponse: this.#transformResponse,
    });

    this.app.controllerManager = new ControllerManager(this.app);

    await this.app.controllerManager.initControllers();
    // Project HTTP boot hook (constructor `bootHttp` option): app-wide HTTP
    // wiring (ad-hoc routes, Express middleware, boot setup). Runs before the
    // adapter mounts.
    if (this.#bootHttp) {
      this.app.logger.verbose('bootHttp: running project HTTP boot hook');
      await this.#bootHttp(this.app);
    }
    this.app.httpServer.mountAdapter();
    await callbackBefore404();
    this.app.httpServer.add404Page();
    this.app.httpServer.addErrorHandler();

    // Boot-time route tree log — walked from the unified registry, so
    // cross-controller middleware accumulation is visible. Verbose-only:
    // production filters this out by default via the logger level.
    this.app.logger.verbose(formatRouteTree(this.app.httpServer.routeRegistry));

    // Bind last: before this point a request would find no routes and get
    // Express's default HTML 404.
    await this.app.httpServer.listen();

    this.#registerShutdownSignals();
  }

  /**
   * Fail fast at boot on misconfiguration that would otherwise surface as a
   * confusing request-time 500: the framework requires Mongo, and an `AUTH_SALT`.
   */
  #assertBootConfig(): void {
    if (!this.getConfig('mongo').connectionString) {
      throw new Error(
        'No Mongo connection configured — set the MONGO_DSN env var. The framework requires a database.',
      );
    }
    if (!this.getConfig('auth').saltSecret) {
      throw new Error(
        'AUTH_SALT is not set. Generate one with `npm run cli generateRandomBytes` and set the AUTH_SALT env var.',
      );
    }
  }

  /**
   * Wire SIGTERM/SIGINT to a graceful shutdown: stop accepting connections,
   * let `'beforeShutdown'` listeners close long-lived ones, drain in-flight
   * requests, then tear down mongo/redis/logger via the `'shutdown'` event. A
   * single unref'd force-exit timer is the safety net — the process dies even
   * if draining or a teardown hook hangs.
   *
   * Registered here (after HTTP is up), never at import time, so importing the
   * framework for tests/codegen has no process-level side effects. Skipped in
   * framework test processes so these handlers don't intercept runner signals.
   */
  #registerShutdownSignals(): void {
    if (process.env.FRAMEWORK_TEST || signalHandlersRegistered) {
      return;
    }
    signalHandlersRegistered = true;
    let shutdownStarted = false;

    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      // Keep the handler installed while shutdown runs. In a cluster, an
      // orchestrator may signal the whole process group and the primary may
      // also forward that signal to this worker. Later deliveries are harmless.
      process.on(signal, async () => {
        if (shutdownStarted) {
          return;
        }
        shutdownStarted = true;
        this.app.logger.info(`${signal} received — shutting down`);
        // Force-exit safety net: fires only if draining or a teardown hook
        // hangs past 10s. Unref'd, so it never keeps the process alive on its
        // own — but it still fires while something ELSE keeps the loop running.
        const forceExit = setTimeout(() => {
          console.error('Shutdown timed out, forcing exit');
          process.exit(1);
        }, 10_000);
        forceExit.unref();
        // Stop accepting first, so a client that reconnects while a listener
        // closes its stream cannot hold the drain open. Upgraded (WebSocket)
        // sockets and long-lived requests such as SSE are not idle, so they
        // stay open, holding the drain until the timer: listeners close them.
        const drained = this.app.httpServer?.shutdown().catch((e) => {
          this.app.logger.error('Error closing HTTP server on shutdown', e);
        });
        await this.#emitBeforeShutdown();
        await drained;
        // Tear down mongo/redis/logger. The listeners' async halves (redis
        // quit(), winston flush) outlive the synchronous `emit`, so set the exit
        // code and let the event loop drain naturally rather than `process.exit(0)`
        // — a hard exit here would cut them off (lost final logs, reset redis
        // socket). With every handle closed the process exits 0 on its own; a
        // leaked handle is force-killed (code 1) by the timer above.
        this.app.events.emit('shutdown');
        process.exitCode = 0;
        // An IPC channel (cluster worker, forked child) is itself a live
        // handle. Close it after HTTP has drained and teardown has started so
        // the parent can observe the clean exit without waiting for the force
        // timer. A cluster worker goes through `cluster.worker.disconnect()`:
        // on a bare `process.disconnect()` Node exits the worker at once,
        // cutting the teardown off.
        if (process.connected) {
          if (cluster.worker) {
            cluster.worker.disconnect();
          } else {
            process.disconnect?.();
          }
        }
      });
    }
  }

  /**
   * Call the `'beforeShutdown'` listeners as `emit` does (the emitter as
   * `this`, no arguments, a `once` listener removed) and await them all, for
   * at most {@link BEFORE_SHUTDOWN_TIMEOUT_MS}. A listener that throws or
   * rejects is logged; neither it nor one that never settles stops the shutdown.
   */
  async #emitBeforeShutdown(): Promise<void> {
    const { events } = this.app;
    // Raw: a `once` wrapper removes itself and returns the listener's result.
    const listeners = events.rawListeners('beforeShutdown');
    if (listeners.length === 0) {
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    const timedOut = await Promise.race([
      Promise.all(
        listeners.map(async (listener) => {
          try {
            await listener.call(events);
          } catch (e) {
            this.app.logger.error("Error in a 'beforeShutdown' listener", e);
          }
        }),
      ).then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), BEFORE_SHUTDOWN_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timer);
    if (timedOut) {
      this.app.logger.warn(
        `'beforeShutdown' listeners did not finish within ${BEFORE_SHUTDOWN_TIMEOUT_MS}ms, continuing shutdown`,
      );
    }
  }

  /**
   * Do an initialization (config reading,  etc)
   */
  async init({
    isSkipModelInit = false,
    isSkipModelLoading = false,
  } = {}): Promise<boolean> {
    if (this.#isInited) {
      return true;
    }
    console.log('Server init...');
    console.time('Server init. Done');
    console.time('Loading config and model files. Time');
    const prom = [this.#initConfigFiles()];
    if (!isSkipModelLoading) {
      prom.push(this.#loadModelFiles());
    }
    await Promise.all(prom);
    console.timeEnd('Loading config and model files. Time');

    if (!isSkipModelInit) {
      await this.initAllModels();
    }

    this.#isInited = true;

    console.timeEnd('Server init. Done');
    console.log(' ');

    return true;
  }

  /**
   * Log a failed index build of `model` once, at error level. Subscribes to the
   * model's documented 'index' event; a successful build reports nothing.
   */
  #logIndexBuildErrors(modelName: string, model: NodeJS.EventEmitter) {
    model.on('index', (error: unknown) => {
      if (error) {
        this.app.logger.error(
          `Failed to build indexes for model '${modelName}'`,
          error,
        );
      }
    });
  }

  /**
   * Connect to mongoose if needed. A failure is logged here only with
   * `reportFailure`; it always rejects.
   */
  async #mongooseConnect(reportFailure: boolean): Promise<void> {
    const mongoose = (await import('mongoose')).default;
    mongoose.set('strictQuery', true);

    // Register the shutdown teardown BEFORE the already-connected early-return:
    // a pre-established connection (CLI reuse, shared-process tests) would
    // otherwise never be closed on shutdown, leaving the process to hang until
    // the force-exit timer. `#mongooseConnect` is memoized, so this runs once.
    this.app.events.on('shutdown', async () => {
      this.app.logger.verbose(
        'Shutdown was called. Closing all mongoose connections',
      );
      for (const c of mongoose.connections) {
        c.close(true);
      }
      // await mongoose.disconnect(); // TODO it have problems with replica-set
    });

    if (mongoose.connection.readyState) {
      // already connected or connecting — nothing to wait for
      return;
    }
    const { connectionString, options } = this.app.getConfig('mongo') as {
      connectionString: string;
      options?: ConnectOptions;
    };
    // Shallow, key by key, values unchanged (in a CLI process `options`
    // already carries `cliOptions`). An `appName` key in it wins over
    // MONGO_APP_NAME, even when set to `undefined`.
    const connectionParams: ConnectOptions = { ...options };
    if (
      !Object.hasOwn(connectionParams, 'appName') &&
      process.env.MONGO_APP_NAME
    ) {
      if (process.env.MONGO_APP_NAME.length >= 64) {
        // https://github.com/mongodb/specifications/blob/master/source/mongodb-handshake/handshake.md?plain=1#L460
        // all metadata 512 and app name 128, better to keep as low as possible
        this.app.logger.error(
          `Mongo connection MONGO_APP_NAME mare then 64 symbols. This is a limitation of mogno driver. Ignoring it  ${process.env.MONGO_APP_NAME}`,
        );
      } else {
        connectionParams.appName = process.env.MONGO_APP_NAME;
      }
    }
    // A key set to `undefined` removes the option, so the connection string
    // decides; the driver is not left to ignore it.
    for (const key of Object.keys(
      connectionParams,
    ) as (keyof ConnectOptions)[]) {
      if (connectionParams[key] === undefined) {
        delete connectionParams[key];
      }
    }

    const appNameLog = connectionParams.appName
      ? ` (appName: ${connectionParams.appName})`
      : '';
    this.app.logger.info(`Connecting to MongoDB${appNameLog}…`);
    const startedAt = performance.now();
    // Returns/awaits the connect promise (unlike the old fire-and-forget
    // `.then`), so callers that need a live connection — model-using CLI
    // commands — can await it. The HTTP server still kicks it off without
    // awaiting.
    try {
      await mongoose.connect(connectionString, connectionParams);
      this.app.logger.info(
        `MongoDB connection established${appNameLog} in ${(
          performance.now() - startedAt
        ).toFixed(0)}ms`,
      );
      mongoose.connection.on('error', (err) => {
        this.app.logger.error('Mongo connection error', err);
        console.error(err);
      });
    } catch (error) {
      if (reportFailure) {
        this.app.logger.error(
          `Can't install mongodb connection${appNameLog} after ${(
            performance.now() - startedAt
          ).toFixed(0)}ms`,
          error,
        );
      }
      throw error;
    }
  }

  /**
   * Load model and init them.
   *
   * `waitForConnection` (model-using CLI commands): block until the mongoose
   * connection is actually established before returning, so the command's first
   * query doesn't race a not-yet-ready connection. A failed connection then
   * rejects without being logged: the caller reports it. The HTTP server leaves
   * it `false` — it kicks the connection off and lets requests buffer until
   * ready; a failure is logged once. Schema registration below never needs a
   * live connection either way.
   */
  async initAllModels({
    waitForConnection = false,
  }: {
    waitForConnection?: boolean;
  } = {}): Promise<void> {
    if (this.#isModelsInited) {
      // already inited
      return;
    }
    const now = performance.now();

    if (!this.#isModelsLoaded) {
      await this.#loadModelFiles();
    }

    if (this.app.getConfig('mongo').connectionString) {
      const { BaseModel, isBaseModelSubclassShape } = await import(
        './modules/BaseModel.ts'
      );
      // Kick the connection off once (shared promise). Not awaited here — model
      // schema registration below works against an unconnected mongoose.
      if (!this.#mongooseConnectionPromise) {
        this.#mongooseConnectionPromise = this.#mongooseConnect(
          !waitForConnection,
        );
      }
      for (const [modelName, ModelConstructor] of this.cache
        .modelConstructors) {
        try {
          let model: AppModel;
          if (ModelConstructor.prototype instanceof BaseModel) {
            const initializedModel = (
              ModelConstructor as typeof BaseModel
            ).initialize();
            model = initializedModel;
          } else if (isBaseModelSubclassShape(ModelConstructor)) {
            // BaseModel-shaped but not `instanceof` this copy's BaseModel →
            // duplicate framework install. Fail loudly instead of misrouting it
            // into the legacy branch below.
            throw new Error(
              `Model '${modelName}' extends BaseModel from a DIFFERENT copy of ` +
                '@adaptivestone/framework than the one loading models, so ' +
                '`instanceof BaseModel` is false and it cannot be initialized. ' +
                'This means @adaptivestone/framework is installed more than once ' +
                '(a duplicate/undeduped install). Fix the duplication so a single ' +
                'copy is shared: run `npm ls @adaptivestone/framework` to find the ' +
                'extra copy, then dedupe (align versions, delete node_modules and ' +
                'reinstall, and check your lockfile).',
            );
          } else {
            const userOld = await import('./models/UserOld.ts');
            if (ModelConstructor === userOld.default) {
              // Loaded for every app: warn when the app asks for it, not here.
              this.#warnUserOldOnUse = userOld.warnUserOldDeprecated;
            } else {
              this.app.logger.warn(
                `Model ${modelName} is old type model. Please update it to BaseModel`,
              );
            }
            const legacyModel = new ModelConstructor(this.app) as AbstractModel;
            // Legacy model shape, removed in v6: stored under the BaseModel
            // type — no structural overlap, hence the double cast.
            model = legacyModel.mongooseModel as unknown as AppModel;
          }
          this.cache.models.set(modelName, model);
          // Mongoose builds the declared indexes on registration (autoIndex on)
          // and swallows a failure; the model's 'index' event still carries it.
          // Discriminators build their own indexes, so watch them too.
          this.#logIndexBuildErrors(modelName, model);
          for (const [name, discriminator] of Object.entries(
            model.discriminators ?? {},
          )) {
            this.#logIndexBuildErrors(name, discriminator);
          }
        } catch (e: unknown) {
          // Fail fast at boot: a broken model that's logged-and-skipped here
          // just becomes a confusing request-time crash when `getModel` returns
          // false. Name the model and its file so the cause is obvious.
          const file = this.cache.modelPaths.find(
            (p) => p.file === modelName,
          )?.path;
          throw new Error(
            `Failed to initialize model '${modelName}'${
              file ? ` (${file})` : ''
            }: ${e instanceof Error ? e.message : String(e)}`,
            { cause: e },
          );
        }
      }

      if (waitForConnection) {
        this.app.logger.info(
          'Waiting for the MongoDB connection to be ready before continuing (caller requested a live connection — avoids racing a not-yet-established connection on the first query)…',
        );
        const waitStartedAt = performance.now();
        // A failure rejects to the caller, which reports it once.
        await this.#mongooseConnectionPromise;
        this.app.logger.info(
          `MongoDB connection ready after ${(
            performance.now() - waitStartedAt
          ).toFixed(0)}ms — continuing.`,
        );
      } else {
        // HTTP server (and any non-waiting caller): the connection is
        // fire-and-forget, so attach a handler to keep a connect failure from
        // surfacing as an unhandled rejection (it's already logged inside
        // `#mongooseConnect`).
        this.#mongooseConnectionPromise.catch(() => {});
      }
    } else {
      this.app.logger.warn(
        'Skipping inited models as we have no mongo connection string',
      );
    }

    this.app.logger.debug(
      `Inited models in ${(performance.now() - now).toFixed(2)}ms`,
    );
    this.#isModelsInited = true;
  }

  async #initConfigFiles(): Promise<boolean> {
    const dirname = url.fileURLToPath(new URL('.', import.meta.url));
    const files = await getFilesPathWithInheritance({
      internalFolder: path.join(dirname, '/config'),
      externalFolder: this.app.foldersConfig.config,
      loggerFileType: 'CONFIG',
      logger: (m) => consoleLogger('info', m),
      // Remember the framework base config an app config replaces (`auth.ts`,
      // not `auth.test.ts`): its env reads type keys the app spreads in.
      onOverridden: ({ path: internalPath, file }) => {
        const parts = file.split('.');
        if (parts.length === 2) {
          this.cache.overriddenConfigPaths.set(parts[0], [internalPath]);
        }
      },
      filter: {
        startWithCapital: false,
      },
    });

    const configFiles: Record<string, Record<string, string>> = {};

    for (const file of files) {
      const config = file.file.split('.');
      if (!configFiles[config[0]]) {
        configFiles[config[0]] = {};
      }
      if (config.length === 2) {
        configFiles[config[0]].default = file.path;
      } else {
        configFiles[config[0]][config[1]] = file.path;
      }
    }

    const loadConfig = async (
      configName: string,
      values: Record<string, string>,
    ) => {
      // The source files that contribute to this config, in merge order: base
      // default first (may be absent for an env-only config), then the
      // NODE_ENV-specific override. Used both to import the values AND (by
      // codegen) to recover env-only key types from source — deriving the list
      // once keeps the two perfectly in sync. Only real paths go in, so
      // `import(undefined)` can never be reached.
      const paths: string[] = [];
      if (values.default) {
        paths.push(values.default);
      }
      if (process.env.NODE_ENV && values[process.env.NODE_ENV]) {
        paths.push(values[process.env.NODE_ENV]);
      }
      if (paths.length === 0) {
        // Env-only config (no base `<name>.ts`) whose env segment doesn't match
        // the current NODE_ENV → no applicable file. Treat it as absent, exactly
        // like a config that was never defined (getConfig warns + returns {}),
        // rather than importing `undefined` and crashing boot with an opaque
        // `Cannot find package 'undefined'`.
        consoleLogger(
          'warn',
          `Config '${configName}' has only environment-specific file(s) [${Object.keys(
            values,
          ).join(
            ', ',
          )}] and no base '${configName}.ts'; none matches NODE_ENV=${
            process.env.NODE_ENV ?? '(unset)'
          }, so it is treated as absent (getConfig('${configName}') returns {}).`,
        );
        return null;
      }
      const result = await Promise.all(paths.map((p) => import(p)));
      return {
        name: configName,
        finalValue: merge(result[0].default, result[1]?.default || {}, {
          arrayMerge: (_destinationArray, sourceArray) => sourceArray,
        }),
        paths,
      };
    };

    const loadingPromises = [];

    for (const [configFile, value] of Object.entries(configFiles)) {
      loadingPromises.push(loadConfig(configFile, value));
    }

    const configs = await Promise.all(loadingPromises);

    for (const config of configs) {
      if (!config) {
        continue;
      }
      this.cache.configs.set(config.name, config.finalValue);
      this.cache.configPaths.set(config.name, config.paths);
    }
    return true;
  }

  async getModelFilesPathsWithInheritance(): Promise<
    { path: string; file: string }[]
  > {
    if (this.cache.modelPaths.length === 0) {
      const dirname = url.fileURLToPath(new URL('.', import.meta.url));
      const files = await getFilesPathWithInheritance({
        internalFolder: path.join(dirname, '/models'),
        externalFolder: this.app.foldersConfig.models,
        loggerFileType: 'MODEL',
        logger: (m) => consoleLogger('info', m),
      });
      for (const file of files) {
        this.cache.modelPaths.push({
          file: file.file.split('.')[0],
          path: file.path,
        });
      }
    }

    return this.cache.modelPaths;
  }

  async #loadModelFiles(): Promise<boolean> {
    if (this.#isModelsLoaded) {
      // already inited
      return true;
    }

    const files = await this.getModelFilesPathsWithInheritance();

    const promises = [];
    for (const file of files) {
      const t = hrtime.bigint();
      promises.push(
        import(file.path).then((f) => ({
          name: file.file,
          file: f,
          took: hrtime.bigint() - t,
        })),
      );
    }

    const loadedModels = await Promise.all(promises);

    for (const model of loadedModels) {
      this.cache.modelConstructors.set(model.name, model.file.default);
    }
    this.#isModelsLoaded = true;
    return true;
  }

  /**
   * Add error logging on promise reject
   */
  addErrorHandling(): void {
    let crashExitStarted = false;
    process.on('uncaughtException', (e) => {
      this.app.logger.error('uncaughtException', e);
      // After an uncaught exception the process state is undefined — a
      // crash-looping process under an orchestrator is visible and recovers
      // cleanly, whereas one that keeps serving from a corrupted state is not.
      // (Skipped in tests so a stray assertion failure doesn't kill the run.)
      if (!process.env.FRAMEWORK_TEST) {
        if (crashExitStarted) {
          return;
        }
        crashExitStarted = true;
        this.#flushSentryThenExit();
      }
    });
    process.on('unhandledRejection', (e) => {
      this.app.logger.error('unhandledRejection', e);
    });
  }

  /** Flush Sentry on an unrecoverable crash, but keep the crash path bounded. */
  #flushSentryThenExit(): void {
    const forceExit = setTimeout(
      () => process.exit(1),
      CRASH_SENTRY_FLUSH_TIMEOUT_MS,
    );
    void (async () => {
      try {
        // Sentry is an optional peer and is initialized by the consumer. The
        // dynamic import keeps it out of ordinary framework startup.
        const Sentry = await import('@sentry/node');
        await Sentry.flush(CRASH_SENTRY_FLUSH_TIMEOUT_MS - 100);
      } catch {
        // Missing or uninitialized Sentry must not prevent the crash exit.
      } finally {
        clearTimeout(forceExit);
        process.exit(1);
      }
    })();
  }

  /**
   * Return config from {configName} (file name) on config folder.
   * Support cache and updating confing into cache
   * Also will update config based on NODE_ENV. If config.js and config.production.js
   * and NODE_ENV is production then we will load base config (config.js) and the load
   * environment config (config.production.js) and overwrite base config options
   * @see updateConfig
   * @param {String} configName name on config file to load
   * @returns {Object} config object. Structure depends of config file
   */
  getConfig(configName: string): Record<string, unknown> {
    if (!this.cache.configs.has(configName)) {
      if (!this.#isInited) {
        throw new Error('You should call Server.init() before using getConfig');
      }
      this.app.logger.warn(
        `You asked for config ${configName} that not exists. Please check you codebase `,
      );
      return {} as Record<string, unknown>;
    }
    return (
      (this.cache.configs.get(configName) as Record<string, unknown>) ||
      ({} as Record<string, unknown>)
    );
  }

  /**
   * Return or create new logger instance. This is a main logger instance
   */
  getLogger(): winston.Logger {
    if (!this.#realLogger) {
      console.time('Creating real logger for server. Time');
      this.#realLogger = this.#createLogger();
      this.app.events.on('shutdown', () => {
        this.#realLogger?.close();
      });
      console.timeEnd('Creating real logger for server. Time');
    }
    return this.#realLogger;
  }

  #createLogger(): winston.Logger {
    const alignColorsAndTime = winston.format.combine(
      winston.format.colorize({
        all: true,
      }),
      winston.format.timestamp(),
      winston.format.printf(
        (info) =>
          `(${process.pid}) \x1B[32m[${info.label ?? 'SERVER'}]\x1B[39m ${
            info.timestamp
          }  ${info.level} : ${info.message} ${info?.stack ?? ''} ${
            info.durationMs ? `Duration: ${info.durationMs}ms` : ''
          }`,
      ),
    );
    const { transports, redact = [] } = this.app.getConfig('log') as TLogConfig;
    function IsConstructor(f: (...args: never) => unknown) {
      try {
        Reflect.construct(String, [], f);
      } catch {
        return false;
      }
      return true;
    }

    const logger = winston.createLogger({
      // Logger-level formats run before every transport, so redaction covers
      // console, Sentry and custom transports alike.
      format: redact.length
        ? winston.format.combine(
            winston.format.errors({ stack: true }),
            createRedactFormat(redact),
          )
        : winston.format.errors({ stack: true }),
      level: 'silly',
    });

    for (const log of transports) {
      if (log.enable) {
        if (log.transport === 'console') {
          logger.add(
            new winston.transports.Console({
              level: log.transportOptions.level,
              format: winston.format.combine(
                winston.format.colorize(),
                alignColorsAndTime,
              ),
            }),
          );
        } else if (log.transport === 'sentry') {
          // Special handling for Sentry - load our wrapper
          import('./services/logging/SentryTransport.ts')
            .then((Tr) => {
              const Transport = Tr.default;
              logger.add(new Transport(log.transportOptions));
            })
            .catch(() => {
              // Silently ignore if wrapper not found (shouldn't happen in production)
              console.warn('[Framework] Sentry transport not available');
            });
        } else {
          import(log.transport)
            .then((Tr) => {
              // Unwrap the default export, then the CJS-interop double-wrap
              // (`{ default: { default: Class } }`), then validate ONCE before
              // `new`. The previous check was inverted — a normal transport
              // whose default export is the constructor failed the guard and was
              // never added.
              let Transport = Tr.default ?? Tr;
              if (!IsConstructor(Transport) && Transport?.default) {
                Transport = Transport.default;
              }
              if (!IsConstructor(Transport)) {
                console.error(
                  `${log.transport} not a constructor. Please check it`,
                );
                return;
              }
              logger.add(new Transport(log.transportOptions));
            })
            .catch((e) => {
              // A bad module name must not become an unhandled rejection
              // (mirrors the sentry branch above).
              console.error(
                `Failed to load logger transport ${log.transport}: ${e}`,
              );
            });
        }
      }
    }

    return logger;
  }

  /**
   * Primary designed for tests when we need to update some configs before start testing
   * Should be called before any initialization was done
   * @TODO send event to all inited components to update config
   * @param {String} configName
   * @param {Object} config
   */
  updateConfig(configName: string, config: Record<string, unknown>) {
    const conf = this.getConfig(configName);
    const newConf = Object.assign(conf, config); // TODO deep clone
    this.cache.configs.set(configName, newConf);
    return newConf;
  }

  async getI18nService() {
    if (this.#i18nService) {
      return this.#i18nService;
    }
    if (!this.#i18nServicePromise) {
      this.#i18nServicePromise = (async () => {
        const I18nService = (await import('./services/i18n/I18n.ts')).I18n; // speed optimisation
        this.#i18nService = new I18nService(this.app);
        return this.#i18nService;
      })();
    }
    return this.#i18nServicePromise;
  }

  /**
   * Return model from {modelName} (file name) on model folder.
   * Support cache
   * @param {String} modelName name on config file to load
   */
  getModel(modelName: string): AppModel | false {
    if (!this.#isInited) {
      // The application logger is config-backed and cannot be constructed
      // before init. Keep this diagnostic useful without triggering a second,
      // misleading getConfig-before-init error while trying to log it.
      console.error(
        '[Framework] You should call Server.init() before using getModel',
      );
      return false;
    }
    // Once per name: `getModel` runs per request, and a legitimate singular
    // ending in `s` (`Address`, `Status`) would otherwise warn on every call.
    if (modelName.endsWith('s') && !this.#pluralWarned.has(modelName)) {
      this.#pluralWarned.add(modelName);
      this.app.logger.warn(
        `Probably your model name '${modelName}' in plural from. Try to avoid plural form`,
      );
    }
    const model = this.cache.models.get(modelName);
    if (!model) {
      this.app.logger.warn(
        `You asked for model ${modelName} that not exists. Please check you codebase `,
      );
      return false;
    }
    if (modelName === 'UserOld' && this.#warnUserOldOnUse) {
      this.#warnUserOldOnUse();
      this.#warnUserOldOnUse = undefined;
    }
    return model;
  }

  /**
   * Resolve a model whose name is only known at runtime.
   *
   * Unlike {@link getModel}, this method never returns `false`: an unknown
   * model name or a lookup before initialization throws after the normal
   * lookup diagnostic has been logged.
   */
  getModelOrThrow(modelName: string): AppModel {
    const model = this.getModel(modelName);
    if (!model) {
      throw new Error(
        `Model '${modelName}' is not available. Check the model name and ensure Server.init() has completed.`,
      );
    }
    return model;
  }

  /**
   * Run cli command into framework (http, ws, etc)
   * @param {String} commandName name of command to load
   */
  async runCliCommand(commandName: string) {
    if (!this.cli) {
      const { default: BaseCli } = await import('./modules/BaseCli.ts'); // Speed optimisation
      this.cli = new BaseCli(this);
    }
    return this.cli.run(commandName);
  }

  /**
   * Get internal cache service
   */
  getCache(): Cache {
    if (!this.cacheService) {
      this.cacheService = new Cache(this.app);
    }
    return this.cacheService;
  }
}

export default Server;
