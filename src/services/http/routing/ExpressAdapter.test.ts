import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createReadStream } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough, Readable } from 'node:stream';
import { describe, it, mock } from 'node:test';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { appInstance } from '../../../helpers/appInstance.ts';
import type { IApp } from '../../../server.ts';
import {
  assertCalled,
  assertCalledTimes,
  assertCalledWith,
  assertNotCalled,
  assertNotCalledWith,
  assertTextMatch,
  pattern,
} from '../../../tests/assertions.ts';
import { stubI18n } from '../../../tests/mocks.ts';
import { builtInResponse } from '../builtInResponse.ts';
import { ExpressResponseWriter } from '../ExpressResponseWriter.ts';
import { HttpError } from '../httpErrors.ts';
import RateLimiter from '../middleware/RateLimiter.ts';
import { HttpResponse } from '../responses.ts';
import { createExpressAdapter } from './ExpressAdapter.ts';
import { RouteRegistry } from './RouteRegistry.ts';

// ─── minimal mocks ───────────────────────────────────────────────────

const fakeApp = {
  getConfig: () => ({}),
} as unknown as IApp;

interface MockRes extends EventEmitter {
  statusCode: number;
  headersSent: boolean;
  writableEnded: boolean;
  headers: Record<string, string>;
  body?: unknown;
  status(code: number): MockRes;
  setHeader(k: string, v: string): MockRes;
  getHeader(k: string): string | undefined;
  getHeaders(): Record<string, string>;
  getHeaderNames(): string[];
  removeHeader(k: string): void;
  json(obj: unknown): MockRes;
  end(): MockRes;
}

const makeRes = (): MockRes => {
  const res = new EventEmitter() as MockRes;
  res.statusCode = 200;
  res.headersSent = false;
  res.writableEnded = false;
  res.headers = {};
  res.status = function (code) {
    this.statusCode = code;
    return this;
  };
  res.setHeader = function (k, v) {
    this.headers[k.toLowerCase()] = v;
    return this;
  };
  res.getHeader = function (k) {
    return this.headers[k.toLowerCase()];
  };
  res.getHeaders = function () {
    return { ...this.headers };
  };
  res.getHeaderNames = function () {
    return Object.keys(this.headers);
  };
  res.removeHeader = function (k) {
    delete this.headers[k.toLowerCase()];
  };
  res.json = function (obj) {
    this.body = obj;
    this.writableEnded = true;
    this.emit('finish');
    return this;
  };
  res.end = function () {
    this.writableEnded = true;
    this.emit('finish');
    return this;
  };
  return res;
};

// The adapter only touches the subset `MockRes` implements. Cast once here so
// the tests keep reading `statusCode` / `body` / `getHeader` off the typed mock.
const asExpressRes = (res: MockRes) => res as unknown as Response;

const makeReq = (method: string, path: string) =>
  ({
    method,
    path,
    url: path,
    headers: {},
    params: {},
    // biome-ignore lint/suspicious/noExplicitAny: minimal request stub
  }) as any;

// App stub exposing a spyable logger so tests can assert what gets logged.
const makeAppWithLogger = () => {
  const error = mock.fn();
  const app = {
    getConfig: () => ({}),
    logger: { error },
  } as unknown as IApp;
  return { app, error };
};

// Flush pending microtasks + timers so a post-`next()` rejection can settle.
const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

// ─── tests ───────────────────────────────────────────────────────────

describe('createExpressAdapter — 404 fallthrough', () => {
  it('calls next() when no path matches', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/users', { handler: async () => {} });

    const adapter = createExpressAdapter(r, fakeApp);
    const next = mock.fn();
    await adapter(makeReq('GET', '/missing'), asExpressRes(makeRes()), next);
    assertCalledWith(next);
  });
});

describe('createExpressAdapter — 405 with Allow', () => {
  it('returns 405 + Allow header when method is not registered', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/users', { handler: async () => {} });
    r.registerRoute('POST', '/users', { handler: async () => {} });

    const adapter = createExpressAdapter(r, fakeApp);
    const res = makeRes();
    await adapter(makeReq('DELETE', '/users'), asExpressRes(res), mock.fn());
    assert.strictEqual(res.statusCode, 405);
    const allow = res.getHeader('allow');
    assert.ok(allow);
    assertTextMatch(allow, /GET/);
    assertTextMatch(allow, /POST/);
    assert.deepStrictEqual(res.body, {
      error: 'METHOD_NOT_ALLOWED',
      message: 'Method not allowed',
    });
  });

  it('routes to a param sibling when the static route lacks the method', async () => {
    let captured: { params: unknown; template: unknown } | null = null;
    const r = new RouteRegistry();
    r.registerRoute('GET', '/editor/event', { handler: async () => {} });
    r.registerRoute('DELETE', '/editor/:slug', {
      handler: async (req: Request, res: Response) => {
        captured = { params: req.params, template: req.route.path };
        res.end();
      },
    });

    const adapter = createExpressAdapter(r, fakeApp);
    const res = makeRes();
    await adapter(
      makeReq('DELETE', '/editor/event'),
      asExpressRes(res),
      mock.fn(),
    );
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(captured, {
      params: { slug: 'event' },
      template: '/editor/:slug',
    });

    const postRes = makeRes();
    await adapter(
      makeReq('POST', '/editor/event'),
      asExpressRes(postRes),
      mock.fn(),
    );
    assert.strictEqual(postRes.statusCode, 405);
    assert.strictEqual(postRes.getHeader('allow'), 'GET, HEAD, DELETE');
  });

  it('translates the 405 and malformed-URL messages', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/users', { handler: async () => {} });
    const adapter = createExpressAdapter(r, fakeApp);
    const i18n = stubI18n({
      'http.methodNotAllowed': 'Метод не разрешён',
      'http.malformedUrl': 'Неверный URL',
    });

    const methodRes = makeRes();
    await adapter(
      { ...makeReq('DELETE', '/users'), appInfo: { i18n } },
      asExpressRes(methodRes),
      mock.fn(),
    );
    assert.deepStrictEqual(methodRes.body, {
      error: 'METHOD_NOT_ALLOWED',
      message: 'Метод не разрешён',
    });

    const malformedRes = makeRes();
    await adapter(
      { ...makeReq('GET', '/users/%E0%A4%A'), appInfo: { i18n } },
      asExpressRes(malformedRes),
      mock.fn(),
    );
    assert.strictEqual(malformedRes.statusCode, 400);
    assert.deepStrictEqual(malformedRes.body, {
      error: 'MALFORMED_URL',
      message: 'Неверный URL',
    });
  });
});

describe('createExpressAdapter — successful match', () => {
  it('invokes the handler with req and res', async () => {
    const handler = mock.fn(async (_req: Request, res: Response) => {
      res.json({ ok: true });
    });
    const r = new RouteRegistry();
    r.registerRoute('GET', '/users', { handler });

    const adapter = createExpressAdapter(r, fakeApp);
    const res = makeRes();
    await adapter(makeReq('GET', '/users'), asExpressRes(res), mock.fn());
    assertCalled(handler);
    assert.deepStrictEqual(res.body, { ok: true });
  });

  it('populates req.params with matched params', async () => {
    let captured: unknown = null;
    const r = new RouteRegistry();
    r.registerRoute('GET', '/users/:id', {
      handler: async (req: Request, res: Response) => {
        captured = req.params;
        res.end();
      },
    });

    const adapter = createExpressAdapter(r, fakeApp);
    await adapter(
      makeReq('GET', '/users/42'),
      asExpressRes(makeRes()),
      mock.fn(),
    );
    assert.deepStrictEqual(captured, { id: '42' });
  });

  it('attaches routeMeta with bodyParsing and handler meta', async () => {
    let captured: unknown = null;
    const r = new RouteRegistry();
    r.registerRoute('POST', '/webhook', {
      handler: async (req: Request, res: Response) => {
        // biome-ignore lint/suspicious/noExplicitAny: routeMeta is runtime extension
        captured = (req as any).routeMeta;
        res.end();
      },
      bodyParsing: 'raw',
      meta: { methodName: 'webhookHandler' },
    });

    const adapter = createExpressAdapter(r, fakeApp);
    await adapter(
      makeReq('POST', '/webhook'),
      asExpressRes(makeRes()),
      mock.fn(),
    );
    assert.deepStrictEqual(captured, {
      bodyParsing: 'raw',
      methodName: 'webhookHandler',
    });
  });
});

describe('createExpressAdapter — middleware order + short-circuit', () => {
  it('runs middlewares in registered order before the handler', async () => {
    const order: string[] = [];
    class FirstMw {
      readonly _kind = 'mw';
      // biome-ignore lint/suspicious/noExplicitAny: minimal mw shape for test
      async middleware(_req: any, _res: any, next: any) {
        order.push('first');
        next();
      }
    }
    class SecondMw {
      readonly _kind = 'mw';
      // biome-ignore lint/suspicious/noExplicitAny: minimal mw shape for test
      async middleware(_req: any, _res: any, next: any) {
        order.push('second');
        next();
      }
    }

    const r = new RouteRegistry();
    r.root.middlewares.push({
      // biome-ignore lint/suspicious/noExplicitAny: synthetic mw class
      Class: FirstMw as any,
    });
    r.registerRoute('GET', '/x', {
      handler: async (_req: Request, res: Response) => {
        order.push('handler');
        res.end();
      },
      middlewares: [
        {
          // biome-ignore lint/suspicious/noExplicitAny: synthetic mw class for tests
          Class: SecondMw as any,
        },
      ],
    });

    const adapter = createExpressAdapter(r, fakeApp);
    await adapter(makeReq('GET', '/x'), asExpressRes(makeRes()), mock.fn());
    assert.deepStrictEqual(order, ['first', 'second', 'handler']);
  });

  it('short-circuits when a middleware ends the response', async () => {
    const order: string[] = [];
    class ShortCircuitMw {
      readonly _kind = 'mw';
      // biome-ignore lint/suspicious/noExplicitAny: minimal mw shape for test
      async middleware(_req: any, res: any) {
        order.push('mw');
        res.status(401).json({ message: 'unauthorized' });
        // does NOT call next
      }
    }

    const r = new RouteRegistry();
    r.root.middlewares.push({
      // biome-ignore lint/suspicious/noExplicitAny: synthetic mw class
      Class: ShortCircuitMw as any,
    });
    r.registerRoute('GET', '/protected', {
      handler: async () => {
        order.push('handler');
      },
    });

    const adapter = createExpressAdapter(r, fakeApp);
    const res = makeRes();
    await adapter(makeReq('GET', '/protected'), asExpressRes(res), mock.fn());
    assert.deepStrictEqual(order, ['mw']); // handler did NOT run
    assert.strictEqual(res.statusCode, 401);
  });
});

describe('createExpressAdapter — error propagation', () => {
  it('passes thrown errors to next(err)', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/boom', {
      handler: async () => {
        throw new Error('handler exploded');
      },
    });

    const adapter = createExpressAdapter(r, fakeApp);
    const next = mock.fn();
    await adapter(makeReq('GET', '/boom'), asExpressRes(makeRes()), next);
    assertCalledWith(next, pattern.any(Error));
    assert.strictEqual(
      next.mock.calls[0]?.arguments[0]?.message,
      'handler exploded',
    );
  });

  it('passes middleware errors to next(err)', async () => {
    class FailingMw {
      readonly _kind = 'mw';
      async middleware() {
        throw new Error('mw exploded');
      }
    }

    const r = new RouteRegistry();
    r.root.middlewares.push({
      // biome-ignore lint/suspicious/noExplicitAny: synthetic mw class
      Class: FailingMw as any,
    });
    r.registerRoute('GET', '/x', { handler: async () => {} });

    const adapter = createExpressAdapter(r, fakeApp);
    const next = mock.fn();
    await adapter(makeReq('GET', '/x'), asExpressRes(makeRes()), next);
    assertCalledWith(next, pattern.any(Error));
    assert.strictEqual(
      next.mock.calls[0]?.arguments[0]?.message,
      'mw exploded',
    );
  });

  it('answers a returned stream that fails without a reason through the error path', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/failing', {
      handler: () =>
        HttpResponse.stream(
          200,
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.error();
            },
          }),
        ),
    });
    const errors: unknown[] = [];
    const server = http.createServer(
      express()
        .use(createExpressAdapter(r, fakeApp))
        .use(
          (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
            errors.push(err);
            res.status(500).end();
          },
        ),
    );
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/failing`);
      assert.strictEqual(response.status, 500);
      assert.strictEqual(errors.length, 1);
      assert.ok(errors[0] instanceof Error);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  /** Request `method /x` through an app whose error sink answers 500; the errors it saw. */
  const requestWithErrorSink = async (
    r: RouteRegistry,
    method: string,
    writer?: ExpressResponseWriter,
  ) => {
    const errors: unknown[] = [];
    const server = http.createServer(
      express()
        .use(createExpressAdapter(r, fakeApp, writer))
        .use(
          (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
            errors.push(err);
            res.status(500).end();
          },
        ),
    );
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/x`, { method });
      return { status: response.status, errors };
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  };
  const failingStream = (reason?: unknown) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(reason);
      },
    });

  it('answers a returned stream that fails with a falsy reason through the error path', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/x', {
      handler: () => HttpResponse.stream(200, failingStream(false)),
    });
    const { status, errors } = await requestWithErrorSink(r, 'GET');
    assert.strictEqual(status, 500);
    assert.strictEqual(errors.length, 1);
    assert.ok(errors[0] instanceof Error);
  });

  it('answers a failed 405 write without a reason through the error path', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/x', { handler: () => HttpResponse.empty(204) });
    const writer = new ExpressResponseWriter({
      transform: (response) =>
        response.status === 405
          ? HttpResponse.stream(405, failingStream())
          : response,
    });
    const { status, errors } = await requestWithErrorSink(r, 'POST', writer);
    assert.strictEqual(status, 500);
    assert.strictEqual(errors.length, 1);
    assert.ok(errors[0] instanceof Error);
  });
});

describe('createExpressAdapter — returned HttpResponse', () => {
  const stubWriter = () => {
    const write = mock.fn(
      async (_response: HttpResponse, _req: Request, _res: Response) => {},
    );
    return { writer: { write }, write };
  };

  it('writes a returned HttpResponse through the writer', async () => {
    const response = HttpResponse.json(201, { id: 'x' });
    const r = new RouteRegistry();
    r.registerRoute('POST', '/users', { handler: async () => response });
    const { writer, write } = stubWriter();
    const req = makeReq('POST', '/users');
    const res = asExpressRes(makeRes());
    const next = mock.fn();

    await createExpressAdapter(r, fakeApp, writer)(req, res, next);

    assertCalledTimes(write, 1);
    assert.deepStrictEqual(write.mock.calls[0]?.arguments, [
      response,
      req,
      res,
    ]);
    assertNotCalled(next);
  });

  it('leaves legacy return values to the handler', async () => {
    const legacyReturns = [
      (_req: Request, res: Response) => res.json({ ok: true }),
      () => ({ kind: 'json', status: 201, headers: [], body: {} }),
      () => undefined,
    ];
    for (const handler of legacyReturns) {
      const r = new RouteRegistry();
      r.registerRoute('GET', '/legacy', { handler });
      const { writer, write } = stubWriter();
      await createExpressAdapter(r, fakeApp, writer)(
        makeReq('GET', '/legacy'),
        asExpressRes(makeRes()),
        mock.fn(),
      );
      assertNotCalled(write);
    }
  });

  it('logs and drops a returned response when the handler also wrote to res', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/mixed', {
      handler: async (_req: Request, res: Response) => {
        res.json({ first: true });
        (res as unknown as MockRes).headersSent = true;
        return HttpResponse.json(200, { second: true });
      },
    });
    const { writer, write } = stubWriter();
    const { app, error } = makeAppWithLogger();
    const res = makeRes();
    const next = mock.fn();

    await createExpressAdapter(r, app, writer)(
      makeReq('GET', '/mixed'),
      asExpressRes(res),
      next,
    );

    assertNotCalled(write);
    assert.deepStrictEqual(res.body, { first: true });
    // The response written to res stays intact: no error goes downstream.
    assertNotCalled(next);
    assertCalledTimes(error, 1);
    assertTextMatch(
      error.mock.calls[0]?.arguments[0],
      /GET \/mixed: the handler both wrote to res and returned an HttpResponse/,
    );
  });

  it('leaves a returned stream alone when the handler also wrote to res', async () => {
    // The handler may be sending this same stream through res.
    let cancels = 0;
    const r = new RouteRegistry();
    r.registerRoute('GET', '/mixed', {
      handler: async (_req: Request, res: Response) => {
        res.json({ first: true });
        (res as unknown as MockRes).headersSent = true;
        return HttpResponse.stream(
          200,
          new ReadableStream<Uint8Array>({
            cancel() {
              cancels += 1;
            },
          }),
        );
      },
    });
    const { writer, write } = stubWriter();
    const { app } = makeAppWithLogger();
    const next = mock.fn();

    await createExpressAdapter(r, app, writer)(
      makeReq('GET', '/mixed'),
      asExpressRes(makeRes()),
      next,
    );
    await flush();

    assertNotCalled(write);
    assertNotCalled(next);
    assert.strictEqual(cancels, 0);
  });

  it('destroys an unread returned Node stream when the handler also wrote to res', async (t) => {
    const source = createReadStream(
      new URL('./nonexistent-stream-review-fixture', import.meta.url),
    );
    // No test error listener: an unhandled open error must fail this test.
    const closed = new Promise<void>((resolve) =>
      source.once('close', resolve),
    );
    t.after(() => source.destroy());
    const r = new RouteRegistry();
    r.registerRoute('GET', '/mixed', {
      handler: async (_req: Request, res: Response) => {
        res.json({ first: true });
        (res as unknown as MockRes).headersSent = true;
        return HttpResponse.stream(200, source);
      },
    });
    const { app } = makeAppWithLogger();

    await createExpressAdapter(r, app, stubWriter().writer)(
      makeReq('GET', '/mixed'),
      asExpressRes(makeRes()),
      mock.fn(),
    );
    await closed;

    assert.ok(source.destroyed, 'the unread source is destroyed');
  });

  it('leaves a Node stream the handler pipes to res running, without crashing on its error', async (t) => {
    const source = new Readable({ read() {} });
    t.after(() => source.destroy());
    const r = new RouteRegistry();
    r.registerRoute('GET', '/mixed', {
      handler: async (_req: Request, res: Response) => {
        source.pipe(res);
        (res as unknown as MockRes).headersSent = true;
        return HttpResponse.stream(200, source);
      },
    });
    const { app } = makeAppWithLogger();
    const res = Object.assign(makeRes(), { write: () => true });

    await createExpressAdapter(r, app, stubWriter().writer)(
      makeReq('GET', '/mixed'),
      asExpressRes(res),
      mock.fn(),
    );
    await flush();

    assert.ok(!source.destroyed, 'the piped source keeps running');
    assert.strictEqual(source.readableFlowing, true);
    // No test error listener: an unhandled error must fail this test.
    const closed = new Promise<void>((resolve) =>
      source.once('close', resolve),
    );
    source.destroy(new Error('source failed'));
    await closed;
  });

  it('treats a stream piped into res and also returned as written to res', async () => {
    const source = new PassThrough();
    const r = new RouteRegistry();
    r.registerRoute('GET', '/piped', {
      handler: (_req: Request, res: Response) => {
        source.pipe(res);
        setImmediate(() => {
          source.write('first,');
          source.end('second');
        });
        return HttpResponse.stream(200, source);
      },
    });
    const writer = new ExpressResponseWriter();
    const write = mock.fn(writer.write.bind(writer));
    const { app, error } = makeAppWithLogger();
    const server = http.createServer(
      express().use(createExpressAdapter(r, app, { write })),
    );
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/piped`);
      assert.strictEqual(await response.text(), 'first,second');
      assertNotCalled(write);
      assertCalledTimes(error, 1);
      assertTextMatch(
        error.mock.calls[0]?.arguments[0],
        /both wrote to res and returned an HttpResponse/,
      );
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('writes a returned response when res has an unpipe listener of its own', async () => {
    const response = HttpResponse.json(200, { ok: true });
    const r = new RouteRegistry();
    r.registerRoute('GET', '/x', { handler: async () => response });
    const { writer, write } = stubWriter();
    const { app, error } = makeAppWithLogger();
    const res = makeRes();
    // Set by an app middleware: not a stream piped into res.
    res.on('unpipe', () => {});

    await createExpressAdapter(r, app, writer)(
      makeReq('GET', '/x'),
      asExpressRes(res),
      mock.fn(),
    );

    assertCalledTimes(write, 1);
    assert.strictEqual(write.mock.calls[0]?.arguments[0], response);
    assertNotCalled(error);
    assert.strictEqual(res.listenerCount('pipe'), 0);
  });

  it('sends a late framework response after a stream piped into res was detached', async () => {
    const produced = HttpResponse.json(200, { ok: true });
    let produce = () => {};
    const ready = new Promise<void>((resolve) => {
      produce = resolve;
    });
    const builtIn = async (req: Request) => {
      await ready;
      return builtInResponse(req, produced);
    };
    const source = new PassThrough();
    const r = new RouteRegistry();
    r.registerRoute('POST', '/login', {
      handler: async (req: Request, res: Response) => {
        source.pipe(res);
        builtIn(req); // neither awaited nor returned
      },
    });
    const { writer, write } = stubWriter();
    const res = asExpressRes(makeRes());
    const emitWarning = mock.method(process, 'emitWarning', () => {});
    try {
      await createExpressAdapter(r, fakeApp, writer)(
        makeReq('POST', '/login'),
        res,
        mock.fn(),
      );
      // Detached before it sent anything.
      source.unpipe(res);

      produce();
      await flush();

      assertCalledTimes(write, 1);
      assert.strictEqual(write.mock.calls[0]?.arguments[0], produced);
    } finally {
      emitWarning.mock.restore();
      source.destroy();
    }
  });

  it('passes a writer failure to next(err)', async () => {
    const failure = new Error('write failed');
    const r = new RouteRegistry();
    r.registerRoute('GET', '/x', { handler: () => HttpResponse.empty(204) });
    const writer = { write: async () => Promise.reject(failure) };
    const next = mock.fn();

    await createExpressAdapter(r, fakeApp, writer)(
      makeReq('GET', '/x'),
      asExpressRes(makeRes()),
      next,
    );

    assertCalledWith(next, failure);
  });

  it('sends a framework response an override awaited but dropped, warning once', async () => {
    const produced = HttpResponse.json(200, { ok: true });
    // The framework handler an app override calls via `super`.
    const builtIn = async (req: Request) => builtInResponse(req, produced);
    const r = new RouteRegistry();
    r.registerRoute('POST', '/login', {
      handler: async (req: Request) => {
        await builtIn(req); // forgot `return`
      },
      meta: { controllerClass: 'DroppingAuth', methodName: 'postLogin' },
    });
    const { writer, write } = stubWriter();
    const emitWarning = mock.method(process, 'emitWarning', () => {});
    try {
      const adapter = createExpressAdapter(r, fakeApp, writer);
      for (let i = 0; i < 2; i += 1) {
        await adapter(
          makeReq('POST', '/login'),
          asExpressRes(makeRes()),
          mock.fn(),
        );
      }
      assertCalledTimes(write, 2);
      assert.strictEqual(write.mock.calls[0]?.arguments[0], produced);
      assertCalledTimes(emitWarning, 1);
      assertCalledWith(
        emitWarning,
        pattern.stringContaining('DroppingAuth.postLogin'),
        pattern.objectContaining({ code: 'ASF_DEP_DROPPED_RESPONSE' }),
      );
    } finally {
      emitWarning.mock.restore();
    }
  });

  it('sends a framework response an override did not await', async () => {
    const produced = HttpResponse.json(200, { ok: true });
    let produce = () => {};
    const ready = new Promise<void>((resolve) => {
      produce = resolve;
    });
    // Like the `Auth` handlers: the response comes after an await.
    const builtIn = async (req: Request) => {
      await ready;
      return builtInResponse(req, produced);
    };
    const r = new RouteRegistry();
    r.registerRoute('POST', '/login', {
      handler: async (req: Request) => {
        builtIn(req); // neither awaited nor returned
      },
      meta: { controllerClass: 'FloatingAuth', methodName: 'postLogin' },
    });
    const { writer, write } = stubWriter();
    const emitWarning = mock.method(process, 'emitWarning', () => {});
    try {
      await createExpressAdapter(r, fakeApp, writer)(
        makeReq('POST', '/login'),
        asExpressRes(makeRes()),
        mock.fn(),
      );
      assertNotCalled(write);

      produce();
      await flush();

      assertCalledTimes(write, 1);
      assert.strictEqual(write.mock.calls[0]?.arguments[0], produced);
      assertCalledWith(
        emitWarning,
        pattern.stringContaining('FloatingAuth.postLogin'),
        pattern.objectContaining({ code: 'ASF_DEP_DROPPED_RESPONSE' }),
      );
    } finally {
      emitWarning.mock.restore();
    }
  });

  it('leaves a late framework response alone when the handler answered meanwhile', async () => {
    let produce = () => {};
    const ready = new Promise<void>((resolve) => {
      produce = resolve;
    });
    const builtIn = async (req: Request) => {
      await ready;
      return builtInResponse(req, HttpResponse.json(200, { ok: true }));
    };
    const r = new RouteRegistry();
    r.registerRoute('POST', '/login', {
      handler: async (req: Request) => {
        builtIn(req); // neither awaited nor returned
      },
    });
    const { writer, write } = stubWriter();
    const res = makeRes();
    await createExpressAdapter(r, fakeApp, writer)(
      makeReq('POST', '/login'),
      asExpressRes(res),
      mock.fn(),
    );
    // The handler answers by itself after it returned.
    res.json({ own: true });
    res.headersSent = true;

    produce();
    await flush();

    assertNotCalled(write);
  });

  it('leaves a late framework response alone when the client disconnected', async () => {
    let produce = () => {};
    const ready = new Promise<void>((resolve) => {
      produce = resolve;
    });
    const builtIn = async (req: Request) => {
      await ready;
      return builtInResponse(req, HttpResponse.json(200, { ok: true }));
    };
    const r = new RouteRegistry();
    r.registerRoute('POST', '/login', {
      handler: async (req: Request) => {
        builtIn(req); // neither awaited nor returned
      },
    });
    const { writer, write } = stubWriter();
    const res = makeRes();
    await createExpressAdapter(r, fakeApp, writer)(
      makeReq('POST', '/login'),
      asExpressRes(res),
      mock.fn(),
    );
    Object.assign(res, { destroyed: true });

    produce();
    await flush();

    assertNotCalled(write);
  });

  it('passes a late writer failure thrown at once to next(err)', async () => {
    const failure = new Error('write threw');
    let produce = () => {};
    const ready = new Promise<void>((resolve) => {
      produce = resolve;
    });
    const builtIn = async (req: Request) => {
      await ready;
      return builtInResponse(req, HttpResponse.json(200, { ok: true }));
    };
    const r = new RouteRegistry();
    r.registerRoute('POST', '/login', {
      handler: async (req: Request) => {
        builtIn(req); // neither awaited nor returned
      },
    });
    const writer = {
      write: (): Promise<void> => {
        throw failure;
      },
    };
    const next = mock.fn();
    const emitWarning = mock.method(process, 'emitWarning', () => {});
    try {
      await createExpressAdapter(r, fakeApp, writer)(
        makeReq('POST', '/login'),
        asExpressRes(makeRes()),
        next,
      );
      produce();
      await flush();

      assertCalledWith(next, failure);
    } finally {
      emitWarning.mock.restore();
    }
  });

  it('lets an override that chained on the framework handler answer first', async () => {
    let produce = () => {};
    const ready = new Promise<void>((resolve) => {
      produce = resolve;
    });
    const builtIn = async (req: Request) => {
      await ready;
      return builtInResponse(req, HttpResponse.json(200, { ok: true }));
    };
    const r = new RouteRegistry();
    r.registerRoute('POST', '/login', {
      handler: async (req: Request, res: Response) => {
        // Not returned: the answer comes from the continuation.
        builtIn(req).then(() => {
          res.json({ own: true });
          (res as unknown as MockRes).headersSent = true;
        });
      },
    });
    const { writer, write } = stubWriter();
    const res = makeRes();
    await createExpressAdapter(r, fakeApp, writer)(
      makeReq('POST', '/login'),
      asExpressRes(res),
      mock.fn(),
    );

    produce();
    await flush();

    assertNotCalled(write);
    assert.deepStrictEqual(res.body, { own: true });
  });

  it("shows a framework response's status on res", () => {
    const res = { statusCode: 200, headersSent: false };
    builtInResponse({ res }, HttpResponse.empty(201));
    assert.strictEqual(res.statusCode, 201);
  });

  it('leaves the status of a response that was already sent', () => {
    const res = { statusCode: 200, headersSent: true };
    builtInResponse({ res }, HttpResponse.empty(404));
    assert.strictEqual(res.statusCode, 200);
  });

  it('leaves a dropped framework response alone when the override answered itself', async () => {
    const r = new RouteRegistry();
    r.registerRoute('POST', '/login', {
      handler: async (req: Request, res: Response) => {
        builtInResponse(req, HttpResponse.json(200, { ok: true }));
        res.json({ own: true });
        (res as unknown as MockRes).headersSent = true;
      },
    });
    const { writer, write } = stubWriter();
    const res = makeRes();
    await createExpressAdapter(r, fakeApp, writer)(
      makeReq('POST', '/login'),
      asExpressRes(res),
      mock.fn(),
    );
    assertNotCalled(write);
    assert.deepStrictEqual(res.body, { own: true });
  });

  it('renders through the Express writer by default', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/users/:id', {
      handler: (req: Request) =>
        HttpResponse.json(
          200,
          { id: req.params.id },
          {
            headers: { 'cache-control': 'no-store' },
          },
        ),
    });
    const app = express();
    app.use(createExpressAdapter(r, fakeApp));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/users/42`);
      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.headers.get('cache-control'), 'no-store');
      assert.deepStrictEqual(await response.json(), { id: '42' });
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('createExpressAdapter — malformed URL', () => {
  it('returns 400 on malformed encoding', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/users', { handler: async () => {} });

    const adapter = createExpressAdapter(r, fakeApp);
    const res = makeRes();
    await adapter(makeReq('GET', '/users/%'), asExpressRes(res), mock.fn());
    assert.strictEqual(res.statusCode, 400);
  });
});

describe('createExpressAdapter — middleware instance caching', () => {
  it('reuses the same middleware instance across requests', async () => {
    let constructCount = 0;
    class CountedMw {
      readonly _kind = 'mw';
      constructor() {
        constructCount += 1;
      }
      // biome-ignore lint/suspicious/noExplicitAny: minimal mw shape for test
      async middleware(_req: any, _res: any, next: any) {
        next();
      }
    }

    const r = new RouteRegistry();
    r.root.middlewares.push({
      // biome-ignore lint/suspicious/noExplicitAny: synthetic mw class
      Class: CountedMw as any,
    });
    r.registerRoute('GET', '/x', {
      handler: async (_req: Request, res: Response) => {
        res.end();
      },
    });

    const adapter = createExpressAdapter(r, fakeApp);
    await adapter(makeReq('GET', '/x'), asExpressRes(makeRes()), mock.fn());
    await adapter(makeReq('GET', '/x'), asExpressRes(makeRes()), mock.fn());
    await adapter(makeReq('GET', '/x'), asExpressRes(makeRes()), mock.fn());

    assert.strictEqual(constructCount, 1);
  });

  it('shares one instance across concurrent requests (no double-construct)', async () => {
    let constructCount = 0;
    class CountedMw {
      readonly _kind = 'mw';
      constructor() {
        constructCount += 1;
      }
      // biome-ignore lint/suspicious/noExplicitAny: minimal mw shape for test
      async middleware(_req: any, _res: any, next: any) {
        // Simulate small async work so several requests overlap.
        await new Promise((resolve) => setTimeout(resolve, 5));
        next();
      }
    }

    const r = new RouteRegistry();
    r.root.middlewares.push({
      // biome-ignore lint/suspicious/noExplicitAny: synthetic mw class
      Class: CountedMw as any,
    });
    r.registerRoute('GET', '/x', {
      handler: async (_req: Request, res: Response) => {
        res.end();
      },
    });

    const adapter = createExpressAdapter(r, fakeApp);
    await Promise.all(
      Array.from({ length: 10 }, () =>
        adapter(makeReq('GET', '/x'), asExpressRes(makeRes()), mock.fn()),
      ),
    );

    assert.strictEqual(constructCount, 1);
  });
});

describe('createExpressAdapter — middleware rejecting without a reason', () => {
  for (const reason of [undefined, null, 0, '', false]) {
    it(`stops the chain when a middleware rejects with ${JSON.stringify(reason) ?? 'undefined'}`, async () => {
      class RejectsMw {
        readonly _kind = 'mw';
        async middleware() {
          throw reason;
        }
      }

      const r = new RouteRegistry();
      r.root.middlewares.push({
        // biome-ignore lint/suspicious/noExplicitAny: synthetic mw class
        Class: RejectsMw as any,
      });
      const handler = mock.fn(async (_req: Request, res: Response) => {
        res.end();
      });
      r.registerRoute('GET', '/x', { handler });

      const adapter = createExpressAdapter(r, fakeApp);
      const next = mock.fn();
      await adapter(makeReq('GET', '/x'), asExpressRes(makeRes()), next);

      assertCalledTimes(handler, 0);
      assertCalledTimes(next, 1);
      const err = next.mock.calls[0]?.arguments[0];
      assert.ok(err instanceof Error);
      assert.ok(err.message.includes('RejectsMw'));
    });
  }
});

describe('createExpressAdapter — late middleware rejection', () => {
  it('logs the error when a middleware rejects after calling next()', async () => {
    class LateRejectMw {
      readonly _kind = 'mw';
      // biome-ignore lint/suspicious/noExplicitAny: minimal mw shape for test
      async middleware(_req: any, _res: any, next: any) {
        next();
        await new Promise((resolve) => setTimeout(resolve, 0));
        throw new Error('late boom');
      }
    }

    const r = new RouteRegistry();
    r.root.middlewares.push({
      // biome-ignore lint/suspicious/noExplicitAny: synthetic mw class
      Class: LateRejectMw as any,
    });
    r.registerRoute('GET', '/x', {
      handler: async (_req: Request, res: Response) => {
        res.end();
      },
    });

    const { app, error } = makeAppWithLogger();
    const adapter = createExpressAdapter(r, app);
    const res = makeRes();
    const next = mock.fn();
    await adapter(makeReq('GET', '/x'), asExpressRes(res), next);
    await flush();

    // The late rejection is surfaced, not swallowed…
    assertCalledTimes(error, 1);
    const logged = String(error.mock.calls[0]?.arguments[0]);
    assert.ok(logged.includes('late boom'));
    assert.ok(logged.includes('LateRejectMw'));
    // …but the already-advanced request still completed normally.
    assert.strictEqual(res.writableEnded, true);
    assertNotCalledWith(next, pattern.any(Error));
  });

  it('stays silent on a benign double next() with no error', async () => {
    class DoubleNextMw {
      readonly _kind = 'mw';
      // biome-ignore lint/suspicious/noExplicitAny: minimal mw shape for test
      async middleware(_req: any, _res: any, next: any) {
        next();
        next();
      }
    }

    const r = new RouteRegistry();
    r.root.middlewares.push({
      // biome-ignore lint/suspicious/noExplicitAny: synthetic mw class
      Class: DoubleNextMw as any,
    });
    r.registerRoute('GET', '/x', {
      handler: async (_req: Request, res: Response) => {
        res.end();
      },
    });

    const { app, error } = makeAppWithLogger();
    const adapter = createExpressAdapter(r, app);
    const res = makeRes();
    await adapter(makeReq('GET', '/x'), asExpressRes(res), mock.fn());
    await flush();

    assertNotCalled(error);
    assert.strictEqual(res.writableEnded, true);
  });
});

describe('createExpressAdapter — match throws non-MalformedPathError', () => {
  it('forwards unknown errors to next(err)', async () => {
    const r = new RouteRegistry();
    r.registerRoute('GET', '/users', { handler: async () => {} });
    const explosion = new Error('registry exploded');
    // biome-ignore lint/suspicious/noExplicitAny: stub for test
    (r as any).match = () => {
      throw explosion;
    };

    const adapter = createExpressAdapter(r, fakeApp);
    const next = mock.fn();
    await adapter(makeReq('GET', '/users'), asExpressRes(makeRes()), next);
    assertCalledWith(next, explosion);
  });
});

describe('registered route rate-limit budgets', () => {
  const setup = () => {
    const registry = new RouteRegistry();
    registry.root.middlewares.push({
      Class: RateLimiter,
      params: {
        driver: 'memory',
        limiterOptions: { points: 1, duration: 60 },
        consumeKeyComponents: {
          ip: true,
          route: true,
          user: false,
          request: [],
        },
      },
    });
    const handler = (_req: Request, res: Response) => res.json({ ok: true });
    registry.registerRoute('GET', '/users/:id', { handler });
    registry.registerRoute('POST', '/users/:id', { handler });
    registry.registerRoute('GET', '/other', { handler });
    const adapter = createExpressAdapter(registry, appInstance);
    const send = async (method: string, path: string) => {
      const req = makeReq(method, path);
      req.appInfo = {
        app: appInstance,
        ip: '203.0.113.1',
        request: {},
        query: {},
        params: {},
      };
      const res = makeRes();
      const next = mock.fn();
      await adapter(req, asExpressRes(res), next);
      // A limited request leaves as a thrown 429 for the final sink to answer.
      const [err] = next.mock.calls[0]?.arguments ?? [];
      if (err && !(err instanceof HttpError)) {
        throw err;
      }
      const status = err instanceof HttpError ? err.status : res.statusCode;
      return { req, status };
    };
    return { registry, handler, send };
  };

  it('shares one budget across case, encoding, trailing slashes, IDs and implicit HEAD', async () => {
    const { send } = setup();
    assert.strictEqual((await send('GET', '/users/1')).status, 200);
    for (const [method, path] of [
      ['GET', '/USERS/1'],
      ['GET', '/%75sers/1'],
      ['GET', '/users/1/'],
      ['GET', '/users/2'],
      ['HEAD', '/users/3'],
    ]) {
      assert.strictEqual((await send(method, path)).status, 429);
    }
  });

  it('keeps separate registered routes and explicit methods independent', async () => {
    const { registry, handler, send } = setup();
    registry.registerRoute('HEAD', '/users/:id', { handler });
    for (const [method, path] of [
      ['GET', '/users/1'],
      ['POST', '/users/2'],
      ['HEAD', '/users/3'],
      ['GET', '/other'],
    ]) {
      const { req, status } = await send(method, path);
      assert.strictEqual(status, 200);
      assert.strictEqual(
        req.route.path,
        path === '/other' ? '/other' : '/users/:id',
      );
      assert.strictEqual((await send(method, path)).status, 429);
    }
  });

  it('resolves the actual template and method when handler entries are reused', async () => {
    const { registry, handler, send } = setup();
    const entry = { handler };
    registry.registerRoute('GET', '/shared/:id', entry);
    registry.registerRoute('HEAD', '/shared/:id', entry);
    registry.registerRoute('GET', '/alias/:id', entry);
    for (const [method, path, template] of [
      ['GET', '/shared/1', '/shared/:id'],
      ['HEAD', '/shared/2', '/shared/:id'],
      ['GET', '/alias/3', '/alias/:id'],
    ]) {
      const { req, status } = await send(method, path);
      assert.strictEqual(req.route.path, template);
      assert.strictEqual(status, 200);
      assert.strictEqual((await send(method, path)).status, 429);
    }
  });

  it('exposes templates for routes registered after mounting', async () => {
    const { registry, handler, send } = setup();
    registry.registerRoute('GET', '/late/:id', { handler });
    const { req, status } = await send('GET', '/late/42');
    assert.strictEqual(req.route.path, '/late/:id');
    assert.strictEqual(status, 200);
    assert.strictEqual((await send('GET', '/late/43')).status, 429);
  });
});
