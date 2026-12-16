import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { describe, it } from 'node:test';
import type { Handler, NextFunction, Response } from 'express';
import express from 'express';
import { PersistentFile } from 'formidable';
import { appInstance } from '../../../helpers/appInstance.ts';
import { stubI18n } from '../../../tests/mocks.ts';
import type { TI18n } from '../../i18n/I18n.ts';
import type { FrameworkRequest } from '../HttpServer.ts';
import { HttpError } from '../httpErrors.ts';

import RequestParser from './RequestParser.ts';

const boundary = 'testboundary18';
const multipartBody =
  `--${boundary}\r\n` +
  `Content-Disposition: form-data; name="title"\r\n\r\n` +
  `hello\r\n` +
  `--${boundary}\r\n` +
  `Content-Disposition: form-data; name="upload"; filename="x.txt"\r\n` +
  `Content-Type: text/plain\r\n\r\n` +
  `file-contents-here\r\n` +
  `--${boundary}--\r\n`;
const multipartCT = `multipart/form-data; boundary=${boundary}`;

const waitFor = async (pred: () => boolean, timeoutMs = 2000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('condition not met in time');
};

// Drives RequestParser through a real HTTP round-trip and returns the resulting
// status + parsed `req.body`. A shim gives the (Express-shaped) status/json the
// error path needs while delegating `once` to the real response so the
// temp-file cleanup (registered on 'finish'/'close') actually runs.
const postToParser = ({
  chunked = false,
  body,
  contentType,
  params,
}: {
  chunked?: boolean;
  body: string;
  contentType: string;
  params?: Record<string, unknown>;
}): Promise<{ status: number; body: Record<string, unknown> }> =>
  new Promise((resolve) => {
    let result = { status: 0, body: {} as Record<string, unknown> };
    const server = createServer(async (req, res) => {
      const frReq = req as unknown as FrameworkRequest;
      frReq.appInfo = { app: appInstance, request: {}, query: {}, params: {} };
      frReq.body = {};
      let status = 200;
      const resShim = {
        status(code: number) {
          status = code;
          return resShim;
        },
        json() {
          res.writeHead(status);
          res.end('{}');
          return resShim;
        },
        once(event: string, cb: () => void) {
          res.once(event, cb);
          return resShim;
        },
        setHeader(name: string, value: string) {
          res.setHeader(name, value);
          return resShim;
        },
      };
      await new RequestParser(appInstance, params).middleware(
        frReq,
        resShim as unknown as Response,
        ((err?: unknown) => {
          // Rejections arrive as an `HttpError` for the error sink.
          if (err) {
            status = (err as HttpError).status;
            res.writeHead(status);
            res.end('{}');
            return;
          }
          result = { status: 200, body: frReq.body };
          res.writeHead(200);
          res.end('ok');
        }) as NextFunction,
      );
      if (status !== 200) {
        result = { status, body: frReq.body };
      }
    });
    server.listen(null, async () => {
      const address = server.address();
      const port = typeof address === 'string' ? 0 : address?.port;
      if (chunked) {
        const clientReq = request(
          {
            port,
            method: 'POST',
            headers: {
              'Content-Type': contentType,
              'Transfer-Encoding': 'chunked',
            },
          },
          (res) => {
            res.resume();
            res.once('end', () => server.close(() => resolve(result)));
          },
        );
        clientReq.on('error', () => server.close(() => resolve(result)));
        clientReq.write(body.slice(0, 256));
        clientReq.end(body.slice(256));
        return;
      }
      await fetch(`http://localhost:${port}/`, {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          'Content-Length': Buffer.byteLength(body).toString(),
        },
        body,
      }).catch(() => {});
      server.close(() => resolve(result));
    });
  });

describe('reqest parser limiter methods', () => {
  it('have description fields', async () => {
    // const middleware = new RequestParser(appInstance);

    assert.notStrictEqual(RequestParser.description, undefined);
  });

  it('middleware that works', async () => {
    await new Promise<boolean>((done) => {
      // from https://github.com/node-formidable/formidable/blob/master/test-node/standalone/promise.test.js

      const server = createServer(async (req: IncomingMessage, res) => {
        // Add appInfo property to req
        (req as unknown as FrameworkRequest).appInfo = {
          app: appInstance,
          request: {},
          query: {},
          params: {},
        };

        const middleware = new RequestParser(appInstance);
        middleware.middleware(
          req as FrameworkRequest,
          // pass the real response so the cleanup hooks (res.once) attach
          res as unknown as Response,
          ((err?: Error) => {
            assert.strictEqual(err, undefined);

            // Get the body once to avoid linting issues
            const reqBody = (req as unknown as FrameworkRequest).body;
            assert.notStrictEqual(reqBody.title, undefined);
            assert.notStrictEqual(reqBody.multipleFiles, undefined);
            assert.ok(reqBody.multipleFiles[0] instanceof PersistentFile);

            res.writeHead(200);
            res.end('ok');
          }) as NextFunction,
        );
      });
      server.listen(null, async () => {
        const address = server.address();
        const chosenPort = typeof address === 'string' ? 0 : address?.port;
        const body = `----13068458571765726332503797717\r
Content-Disposition: form-data; name="title"\r
\r
a\r
----13068458571765726332503797717\r
Content-Disposition: form-data; name="multipleFiles"; filename="x.txt"\r
Content-Type: application/x-javascript\r
\r
\r
\r
a\r
b\r
c\r
d\r
\r
----13068458571765726332503797717--\r
`;
        await fetch(String(new URL(`http:localhost:${chosenPort}/`)), {
          method: 'POST',
          headers: {
            'Content-Length': body.length.toString(),
            Host: `localhost:${chosenPort}`,
            'Content-Type':
              'multipart/form-data; boundary=--13068458571765726332503797717',
          },
          body,
        }).catch((err) => {
          console.error(err);
          done(err);
        });
        server.close(() => {
          done(true);
        });
      });
    });
  });

  it('middleware with a problem', async () => {
    await new Promise<boolean>((done) => {
      // from https://github.com/node-formidable/formidable/blob/master/test-node/standalone/promise.test.js

      const server = createServer(async (req: IncomingMessage, res) => {
        const frReq = {
          ...req,
          appInfo: {
            app: appInstance,
            request: {},
            query: {},
          },
          body: {},
        } as FrameworkRequest;
        const middleware = new RequestParser(appInstance);
        let status = 0;

        const resp = {
          status: (code: number) => {
            status = code;
            return resp;
          },
          json: () => resp,
          once: () => resp,
        };
        await middleware.middleware(
          frReq,
          resp as unknown as Response,
          ((err?: unknown) => {
            // The rejection is passed on for the error sink to answer.
            status = err instanceof HttpError ? err.status : status;
          }) as NextFunction,
        );

        assert.strictEqual(status, 400);
        // expect(err).toBeDefined();

        res.writeHead(200);
        res.end('ok');
      });
      server.listen(null, async () => {
        const address = server.address();
        const chosenPort = typeof address === 'string' ? 0 : address?.port;
        const body = 'someBadBody';

        await fetch(String(new URL(`http:localhost:${chosenPort}/`)), {
          method: 'POST',
          headers: {
            'Content-Length': body.length.toString(),
            Host: `localhost:${chosenPort}`,
            'Content-Type': 'badContentType',
          },
          body,
        }).catch((err) => {
          console.error(err);
          done(err);
        });
        server.close(() => {
          done(true);
        });
      });
    });
  });

  describe('limits + cleanup + field shapes (doc 18)', () => {
    it('removes the spooled temp file after the response finishes', async () => {
      const { body } = await postToParser({
        body: multipartBody,
        contentType: multipartCT,
      });
      const upload = body.upload as { filepath: string }[];
      const filepath = upload[0].filepath;
      assert.ok(filepath);
      // cleanup unlinks asynchronously on 'finish'; poll for removal.
      await waitFor(() => !existsSync(filepath));
    });

    it('returns 413 and leaves no temp file when an upload exceeds maxFileSize', async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'rp-413-'));
      try {
        const { status } = await postToParser({
          body: multipartBody,
          contentType: multipartCT,
          params: { maxFileSize: 2, uploadDir: dir },
        });
        assert.strictEqual(status, 413);
        await waitFor(() => readdirSync(dir).length === 0);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('uses maxFileSize for octet-stream instead of maxFieldsSize', async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'rp-octetstream-'));
      try {
        const binary = 'binary upload larger than the field limit';
        const { status, body } = await postToParser({
          body: binary,
          contentType: 'application/octet-stream',
          params: {
            maxFileSize: 128,
            maxTotalFileSize: 128,
            maxFieldsSize: 8,
            uploadDir: dir,
          },
        });

        assert.strictEqual(status, 200);
        const fileValue = body.file as
          | { size: number; filepath: string }
          | { size: number; filepath: string }[];
        const file = Array.isArray(fileValue) ? fileValue[0] : fileValue;
        assert.ok(file);
        assert.strictEqual(file.size, Buffer.byteLength(binary));
        await waitFor(() => readdirSync(dir).length === 0);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('returns 413 and leaves no temp file when an octet-stream body exceeds maxFileSize', async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'rp-octet-413-'));
      try {
        const { status } = await postToParser({
          body: 'x'.repeat(4096),
          contentType: 'application/octet-stream',
          params: { maxFileSize: 1024, uploadDir: dir },
        });
        assert.strictEqual(status, 413);
        await waitFor(() => readdirSync(dir).length === 0);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('answers an octet-stream temp-file write error with 400 instead of crashing', async () => {
      const { status } = await postToParser({
        body: 'binary',
        contentType: 'application/octet-stream',
        params: {
          uploadDir: path.join(os.tmpdir(), `rp-missing-${Date.now()}`, 'x'),
        },
      });
      assert.strictEqual(status, 400);
    });

    it('bounds an octet-stream body by maxTotalFileSize when it is lower', async () => {
      const { status } = await postToParser({
        body: 'x'.repeat(4096),
        contentType: 'application/octet-stream',
        params: { maxFileSize: 8192, maxTotalFileSize: 1024 },
      });
      assert.strictEqual(status, 413);
    });

    it('keeps the files of one field in the order they were sent', async () => {
      const part = (name: string) =>
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="media"; filename="${name}"\r\n` +
        `Content-Type: text/plain\r\n\r\n` +
        `${name}\r\n`;
      // The first file's write finishes last, so formidable reports it last.
      const fileWriteStreamHandler = (file: { originalFilename?: string }) =>
        new Writable({
          write(_chunk, _encoding, callback) {
            callback();
          },
          final(callback) {
            setTimeout(callback, file.originalFilename === 'a.txt' ? 50 : 0);
          },
        });
      const { status, body } = await postToParser({
        body: `${part('a.txt')}${part('b.txt')}--${boundary}--\r\n`,
        contentType: multipartCT,
        params: { fileWriteStreamHandler },
      });
      assert.strictEqual(status, 200);
      const media = body.media as { originalFilename: string }[];
      assert.deepStrictEqual(
        media.map((f) => f.originalFilename),
        ['a.txt', 'b.txt'],
      );
    });

    it('normalizes a single urlencoded field to a scalar (fixes GetUserByToken)', async () => {
      const { body } = await postToParser({
        body: 'token=abc',
        contentType: 'application/x-www-form-urlencoded',
      });
      assert.strictEqual(body.token, 'abc'); // scalar, not ['abc']
    });

    it('keeps repeated urlencoded keys as arrays', async () => {
      const { body } = await postToParser({
        body: 'tags=a&tags=b',
        contentType: 'application/x-www-form-urlencoded',
      });
      assert.deepStrictEqual(body.tags, ['a', 'b']);
    });

    it('leaves json bodies untouched (single-element arrays not collapsed)', async () => {
      const { body } = await postToParser({
        body: JSON.stringify({ token: 'abc', tags: ['x'] }),
        contentType: 'application/json',
      });
      assert.strictEqual(body.token, 'abc');
      assert.deepStrictEqual(body.tags, ['x']);
    });
  });
});

// A request the parser can consume without an HTTP round-trip: a readable body
// plus the headers formidable reads. `contentLength` may lie about the body —
// that is exactly what the declared-length guard checks.
const makeRequest = ({
  body,
  contentType,
  contentLength,
  i18n,
}: {
  body: string;
  contentType: string;
  contentLength?: string;
  i18n?: TI18n;
}) => {
  const req = Readable.from([Buffer.from(body)]) as unknown as FrameworkRequest;
  (req as unknown as { headers: Record<string, string> }).headers = {
    'content-type': contentType,
    'content-length': contentLength ?? String(Buffer.byteLength(body)),
  };
  req.appInfo = {
    app: appInstance,
    request: {},
    query: {},
    params: {},
    i18n,
  };
  req.body = {};
  return req;
};

const makeChunkedRequest = ({
  chunks,
  contentType,
}: {
  chunks: Buffer[];
  contentType: string;
}) => {
  const req = Readable.from(chunks) as unknown as FrameworkRequest;
  (req as unknown as { headers: Record<string, string> }).headers = {
    'content-type': contentType,
    'content-length': String(
      chunks.reduce((total, chunk) => total + chunk.length, 0),
    ),
  };
  req.appInfo = { app: appInstance, request: {}, query: {}, params: {} };
  req.body = {};
  return req;
};

const runParser = async (
  req: FrameworkRequest,
  params?: Record<string, unknown>,
) => {
  let status = 0;
  let code: string | undefined;
  let payload: Record<string, unknown> = {};
  const res = {
    status(statusCode: number) {
      status = statusCode;
      return res;
    },
    json(body: Record<string, unknown>) {
      payload = body;
      return res;
    },
    once() {
      return res;
    },
    setHeader() {
      return res;
    },
  };
  await new RequestParser(appInstance, params).middleware(
    req,
    res as unknown as Response,
    ((err?: unknown) => {
      if (err instanceof HttpError) {
        status = err.status;
        code = err.code;
        payload = { message: err.message };
      }
    }) as NextFunction,
  );
  return { status, code, payload };
};

/**
 * All three rejection bodies go through `translate()`: an app that ships the
 * `middleware.requestParser.*` keys gets its own wording, an app that does not
 * keeps the exact English text.
 */
describe('request parser message translation', () => {
  const englishTooLarge =
    'Request entity too large. Your upload exceeds the allowed size or count limits.';
  const englishParseError =
    'Error to parse your request. You provided invalid content type or content-length. Please check your request headers and content type.';
  const tooLargeKey = 'middleware.requestParser.entityTooLarge';
  const parseErrorKey = 'middleware.requestParser.parseError';

  const oversizedJson = (i18n?: TI18n) =>
    makeRequest({
      body: '{}',
      contentType: 'application/json',
      contentLength: String(64 * 1024 * 1024),
      i18n,
    });

  const oversizedUpload = (i18n?: TI18n) => {
    const uploadBoundary = 'translationboundary';
    return makeRequest({
      body:
        `--${uploadBoundary}\r\n` +
        `Content-Disposition: form-data; name="upload"; filename="x.txt"\r\n` +
        `Content-Type: text/plain\r\n\r\n` +
        `file-contents-here\r\n` +
        `--${uploadBoundary}--\r\n`,
      contentType: `multipart/form-data; boundary=${uploadBoundary}`,
      i18n,
    });
  };

  const unparsable = (i18n?: TI18n) =>
    makeRequest({ body: 'someBadBody', contentType: 'badContentType', i18n });

  it('413 (declared content-length) keeps the English text without the key', async () => {
    const i18nService = await appInstance.getI18nService();
    const { status, code, payload } = await runParser(
      oversizedJson(await i18nService.getI18nForLang('en')),
    );

    assert.strictEqual(status, 413);
    assert.strictEqual(code, 'PAYLOAD_TOO_LARGE');
    assert.deepStrictEqual(payload, { message: englishTooLarge });
  });

  it('413 (declared content-length) uses the app translation', async () => {
    const { status, payload } = await runParser(
      oversizedJson(stubI18n({ [tooLargeKey]: 'Запрос слишком большой' })),
    );

    assert.strictEqual(status, 413);
    assert.deepStrictEqual(payload, { message: 'Запрос слишком большой' });
  });

  it('413 (parser limit) keeps the English text without the key', async () => {
    const i18nService = await appInstance.getI18nService();
    const { status, payload } = await runParser(
      oversizedUpload(await i18nService.getI18nForLang('en')),
      { maxFileSize: 2 },
    );

    assert.strictEqual(status, 413);
    assert.deepStrictEqual(payload, { message: englishTooLarge });
  });

  it('413 (parser limit) uses the app translation', async () => {
    const { status, payload } = await runParser(
      oversizedUpload(stubI18n({ [tooLargeKey]: 'Запрос слишком большой' })),
      { maxFileSize: 2 },
    );

    assert.strictEqual(status, 413);
    assert.deepStrictEqual(payload, { message: 'Запрос слишком большой' });
  });

  it('400 keeps the English text without the key', async () => {
    const i18nService = await appInstance.getI18nService();
    const { status, code, payload } = await runParser(
      unparsable(await i18nService.getI18nForLang('en')),
    );

    assert.strictEqual(status, 400);
    assert.strictEqual(code, 'MALFORMED_BODY');
    assert.deepStrictEqual(payload, { message: englishParseError });
  });

  it('400 uses the app translation', async () => {
    const { status, payload } = await runParser(
      unparsable(stubI18n({ [parseErrorKey]: 'Не удалось разобрать запрос' })),
    );

    assert.strictEqual(status, 400);
    assert.deepStrictEqual(payload, { message: 'Не удалось разобрать запрос' });
  });
});

describe('request parser media-type isolation', () => {
  it('enforces declared limits when JSON parameters contain multipart', async () => {
    const result = await postToParser({
      body: JSON.stringify({ value: 'x'.repeat(100) }),
      contentType: 'application/json; note=multipart',
      params: { maxFieldsSize: 32 },
    });
    assert.strictEqual(result.status, 413);
    assert.deepStrictEqual(result.body, {});
  });

  it('parses bounded JSON regardless of misleading header parameters', async () => {
    for (const contentType of [
      'application/json; note=multipart',
      'APPLICATION/JSON; charset=utf-8',
    ]) {
      const result = await postToParser({ body: '{"ok":true}', contentType });
      assert.strictEqual(result.status, 200);
      assert.deepStrictEqual(result.body, { ok: true });
    }
  });

  it('parses CSP violation reports as JSON (default config)', async () => {
    const report = { 'csp-report': { 'blocked-uri': 'inline' } };
    const result = await postToParser({
      body: JSON.stringify(report),
      contentType: 'Application/CSP-Report; charset=utf-8',
    });
    assert.strictEqual(result.status, 200);
    assert.deepStrictEqual(result.body, report);
  });

  it('parses media types mapped in mediaTypes', async () => {
    const json = await postToParser({
      body: '{"ok":true}',
      contentType: 'application/x-amz-json-1.1',
      params: { mediaTypes: { 'Application/X-Amz-Json-1.1': 'json' } },
    });
    assert.deepStrictEqual(json, { status: 200, body: { ok: true } });

    const urlencoded = await postToParser({
      body: 'token=abc&tags=a&tags=b',
      contentType: 'application/x-legacy-form; note=json',
      params: { mediaTypes: { 'application/x-legacy-form': 'urlencoded' } },
    });
    assert.deepStrictEqual(urlencoded, {
      status: 200,
      body: { token: 'abc', tags: ['a', 'b'] },
    });
  });

  it('decodes every UTF-8 split point for built-in and mapped JSON', async () => {
    const message = { text: 'Привет, мир! 🌍' };
    const json = Buffer.from(JSON.stringify(message));
    for (const contentType of [
      'application/json',
      'application/vnd.example+json',
      'application/csp-report',
    ]) {
      for (let i = 1; i < json.length; i++) {
        const chunks = [json.subarray(0, i), json.subarray(i)];
        const req = makeChunkedRequest({ chunks, contentType });
        const result = await runParser(req);
        assert.strictEqual(result.status, 0, contentType);
        assert.deepStrictEqual(req.body, message, contentType);
      }
    }
  });

  it('keeps rejected JSON out of parser logs and the error response', async () => {
    const req = makeRequest({
      body: 'PRIVATE_JSON_MARKER',
      contentType: 'application/json',
    });
    const lines: unknown[] = [];
    const parser = new RequestParser(appInstance);
    const log = (...args: unknown[]) => {
      lines.push(args);
    };
    Object.defineProperty(parser, 'logger', {
      value: { error: log, verbose: log },
    });
    let failure: unknown;
    await parser.middleware(req, {} as Response, (error?: unknown) => {
      failure = error;
    });
    assert.ok(failure instanceof HttpError);
    assert.strictEqual(failure.status, 400);
    assert.match(JSON.stringify(lines), /Parsing failed/);
    assert.doesNotMatch(
      JSON.stringify([lines, failure.message]),
      /PRIVATE_JSON_MARKER/,
    );
  });

  it('keeps an empty zero-length JSON request successful without transfer encoding', async () => {
    const req = makeRequest({
      body: '',
      contentType: 'application/json',
      contentLength: '0',
    });
    const result = await runParser(req);
    assert.strictEqual(result.status, 0);
    assert.deepStrictEqual(req.body, {});
  });

  it('bounds mapped JSON with maxFieldsSize', async () => {
    const result = await postToParser({
      body: JSON.stringify({ value: 'x'.repeat(100) }),
      contentType: 'application/csp-report',
      params: { maxFieldsSize: 32 },
    });
    assert.strictEqual(result.status, 413);
  });

  it('parses only the media types listed in mediaTypes', async () => {
    for (const [contentType, mediaTypes] of [
      ['application/csp-report', {}],
      ['application/x-custom', { 'application/x-custom': 'xml' }],
      ['constructor', {}],
      ['__proto__', {}],
    ] as const) {
      const result = await postToParser({
        body: '{"ok":true}',
        contentType,
        params: { mediaTypes },
      });
      assert.strictEqual(result.status, 400, contentType);
    }
  });

  it('limits header bytes across chunks and duplicate headers, separately per part', async () => {
    const field = 'Content-Disposition: form-data; name="a"';
    const part = `--${boundary}\r\n${field}\r\n\r\ntext\r\n`;
    const end = `--${boundary}--\r\n`;
    const maxMultipartHeaderSize = Buffer.byteLength(field.replace(': ', ''));
    const accepted = await postToParser({
      body: part + part + end,
      contentType: multipartCT,
      params: { maxMultipartHeaderSize },
    });
    assert.strictEqual(accepted.status, 200);
    assert.deepStrictEqual(accepted.body.a, ['text', 'text']);

    const req = makeChunkedRequest({
      contentType: multipartCT,
      chunks: [
        Buffer.from(`--${boundary}\r\nX: a\r\nX: b\r\n${field.slice(0, -3)}`),
        Buffer.from(`${field.slice(-3)}\r\n\r\ntext\r\n${end}`),
      ],
    });
    const result = await runParser(req, { maxMultipartHeaderSize });
    assert.strictEqual(result.status, 413);
    assert.deepStrictEqual(req.body, {});
  });

  it('rejects a single oversized part header under the default total budget', async () => {
    const { status } = await postToParser({
      chunked: true,
      body: multipartBody.replace(
        'name="title"',
        `name="${'x'.repeat(16 * 1024)}"`,
      ),
      contentType: multipartCT,
    });
    assert.strictEqual(status, 413);
  });

  it('keeps multipart boundaries containing json on the multipart parser', async () => {
    const result = await postToParser({
      body: multipartBody.replaceAll(boundary, 'boundary-json'),
      contentType: 'MULTIPART/FORM-DATA; boundary=boundary-json',
      params: { maxFieldsSize: 8 },
    });
    assert.strictEqual(result.status, 200);
    assert.strictEqual(result.body.title, 'hello');
    assert.ok(result.body.upload);
  });

  it('bounds streamed JSON even without a declared length', async () => {
    const req = makeRequest({
      body: JSON.stringify({ value: 'x'.repeat(100) }),
      contentType: 'application/json; note=multipart',
    });
    delete req.headers['content-length'];
    req.headers['transfer-encoding'] = 'chunked';
    const result = await runParser(req, { maxFieldsSize: 32 });
    assert.strictEqual(result.status, 413);
    assert.deepStrictEqual(req.body, {});
  });

  it('derives the multipart budget from file, field and part limits', async () => {
    const req = makeRequest({
      body: multipartBody,
      contentType: multipartCT,
      contentLength: String(128 + 64 + 2 * 4096 + 1),
    });
    const result = await runParser(req, {
      maxFiles: 1,
      maxFields: 1,
      maxTotalFileSize: 128,
      maxFieldsSize: 64,
    });
    assert.strictEqual(result.status, 413);
  });

  it('bounds a multipart body by its configured declared total size', async () => {
    const req = makeRequest({ body: multipartBody, contentType: multipartCT });
    const result = await runParser(req, { maxMultipartBodySize: 32 });
    assert.strictEqual(result.status, 413);
  });

  it('bounds streamed multipart framing and cleans up opened upload files', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rp-multipart-body-413-'));
    const fileBoundary = 'largebodyboundary';
    const body =
      `--${fileBoundary}\r\n` +
      'Content-Disposition: form-data; name="upload"; filename="x.txt"\r\n' +
      'Content-Type: text/plain\r\n\r\n' +
      `${'x'.repeat(8192)}\r\n` +
      `--${fileBoundary}--\r\n`;
    try {
      const { status } = await postToParser({
        chunked: true,
        body,
        contentType: `multipart/form-data; boundary=${fileBoundary}`,
        params: {
          maxMultipartBodySize: 512,
          maxFileSize: 16 * 1024,
          maxTotalFileSize: 16 * 1024,
          uploadDir: dir,
        },
      });
      assert.strictEqual(status, 413);
      // Allow a pending fileBegin/open to finish so the assertion also catches
      // files that would otherwise appear just after the response cleanup.
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.deepStrictEqual(readdirSync(dir), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('bounds a streamed octet-stream body even without a declared length', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rp-octet-stream-'));
    try {
      const req = makeRequest({
        body: 'x'.repeat(4096),
        contentType: 'application/octet-stream',
      });
      delete req.headers['content-length'];
      req.headers['transfer-encoding'] = 'chunked';
      const result = await runParser(req, {
        maxFileSize: 1024,
        uploadDir: dir,
      });
      assert.strictEqual(result.status, 413);
    } finally {
      // No response finishes here, so the temp file is not cleaned up and
      // formidable may still be creating it: retry while the dir is not empty.
      rmSync(dir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 10,
      });
    }
  });

  it('answers an oversized streamed body with 413, not a connection reset', async () => {
    const app = express();
    app.use((req, _res, next) => {
      (req as unknown as FrameworkRequest).appInfo = {
        app: appInstance,
        request: {},
        query: {},
        params: {},
      };
      next();
    });
    app.use(
      new RequestParser(appInstance, {
        maxFieldsSize: 32,
      }).getMiddleware() as Handler,
    );
    app.use((_req, res) => {
      res.json({ ok: true });
    });
    // Answer at once like the framework's final sink: Express's default
    // handler would first drain the unread (endless) body.
    app.use(
      (err: HttpError, _req: unknown, res: Response, _next: NextFunction) => {
        res.status(err.status).json({ message: err.message });
      },
    );
    const server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const response = await new Promise<{ status?: number; close?: string }>(
        (resolve, reject) => {
          const clientReq = request(
            {
              port,
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
            },
            (res) => {
              res.resume();
              resolve({
                status: res.statusCode,
                close: res.headers.connection,
              });
            },
          );
          // Keep streaming (chunked, no length) past the limit until answered.
          const writer = setInterval(() => clientReq.write('x'.repeat(64)), 5);
          clientReq.on('response', () => {
            clearInterval(writer);
            clientReq.destroy();
          });
          clientReq.on('close', () => clearInterval(writer));
          clientReq.on('error', reject);
          clientReq.write('{"value":"');
        },
      );
      assert.deepStrictEqual(response, { status: 413, close: 'close' });
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

// A subclass answering with `res.json(...)` must keep compiling
// (`check:types:tests`).
describe('request parser subclasses', () => {
  it('may answer with a response instead of calling next()', async () => {
    const answered = { answered: true } as unknown as Response;
    class MyRequestParser extends RequestParser {
      async middleware(_req: FrameworkRequest, res: Response) {
        return res.status(400).json({});
      }
    }
    const res = {
      status: () => res,
      json: () => answered,
    } as unknown as Response;
    const result = await new MyRequestParser(appInstance).middleware(
      {} as FrameworkRequest,
      res,
    );
    assert.strictEqual(result, answered);
  });
});
