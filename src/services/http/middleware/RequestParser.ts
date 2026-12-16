import { unlink } from 'node:fs/promises';
import type { IncomingHttpHeaders } from 'node:http';
import type { Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type { NextFunction, Response } from 'express';
import formidable, { multipart, octetstream, querystring } from 'formidable';
import type ThttpConfig from '../../../config/http.ts';
import { normalizeContentType } from '../../validate/contentType.ts';
import type { FrameworkRequest } from '../HttpServer.ts';
import { FRAMEWORK_ERROR_CODES, HttpError } from '../httpErrors.ts';
import AbstractMiddleware from './AbstractMiddleware.ts';

/** Built-in body formats that other media types can be parsed as. */
export type RequestBodyFormat = 'json' | 'urlencoded';

const defaultJsonBodySize = 2 * 1024 * 1024;
const multipartPartOverhead = 4 * 1024;
const maxMultipartOverhead = 1024 * 1024;

class RequestBodyTooLargeError extends Error {}

/** Count the bytes Formidable buffers for each part, including duplicate headers. */
function limitPartHeaders(
  form: ReturnType<typeof formidable>,
  maxBytes: number,
  onLimit: () => void,
) {
  // Formidable 3 exposes complete headers to onPart only after buffering.
  // Observe its multipart plugin's stream before the first request chunk.
  form.on('pluginsResults', () => {
    const { type, _parser: parser } = form as unknown as {
      type?: string;
      _parser?: Transform;
    };
    if (type !== 'multipart' || !parser) {
      return;
    }
    let bytes = 0;
    parser.on('data', ({ name, start, end }) => {
      if (name === 'partBegin') {
        bytes = 0;
      }
      if (name !== 'headerField' && name !== 'headerValue') {
        return;
      }
      bytes += end - start;
      if (bytes > maxBytes) {
        onLimit();
        parser.destroy(new RequestBodyTooLargeError());
      }
    });
  });
}

/** Reads bounded JSON while preserving UTF-8 characters split across chunks. */
async function readJsonBody(req: FrameworkRequest, maxBytes: number) {
  const decoder = new StringDecoder('utf8');
  let body = '';
  let bytes = 0;
  // Keep the socket writable for a 413 even when the body is still arriving.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > maxBytes) {
      req.pause();
      throw new RequestBodyTooLargeError();
    }
    body += decoder.write(buffer);
  }
  return body + decoder.end();
}

/**
 * The body format `config.http.requestParser.mediaTypes` assigns to a media
 * type. Keys match case-insensitively; unknown formats are ignored.
 */
function findBodyFormat(
  mediaType: string | null,
  mediaTypes: unknown,
): RequestBodyFormat | undefined {
  if (!mediaType || typeof mediaTypes !== 'object' || mediaTypes === null) {
    return undefined;
  }
  let format: unknown;
  for (const [key, value] of Object.entries(mediaTypes)) {
    if (key.toLowerCase() === mediaType) {
      format = value;
    }
  }
  return format === 'json' || format === 'urlencoded' ? format : undefined;
}

/**
 * Formidable's plugins check the `Content-Type` header themselves. Show the
 * plugin its own media type so a mapped type reaches that parser.
 */
function asMediaType(
  plugin: formidable.PluginFunction,
  mediaType: string,
): formidable.PluginFunction {
  return (form, options) => {
    const target = form as unknown as { headers: IncomingHttpHeaders };
    const { headers } = target;
    target.headers = { ...headers, 'content-type': mediaType };
    try {
      plugin(form, options);
    } finally {
      target.headers = headers;
    }
  };
}

/**
 * Parses multipart, urlencoded, octet-stream and JSON request bodies into
 * `req.body`. Size and count limits come from `config.http.requestParser`
 * (explicit per-mount params override them), and so do extra media types to
 * parse as JSON or urlencoded (`mediaTypes`). Spooled upload temp files are
 * unlinked once the response finishes — a handler that needs to keep an upload
 * MUST move or copy it (e.g. `fs.rename`) before responding. An oversized body
 * (413) or an unparsable one (400) is passed on as an `HttpError`, so the
 * error-handler registry answers it.
 */
class RequestParser extends AbstractMiddleware {
  static get description() {
    return 'Parses incoming request. Based on Formidable library';
  }

  async middleware(
    req: FrameworkRequest,
    res: Response,
    next: NextFunction,
  ): // Base return type, so a subclass may still answer with a response.
  // biome-ignore lint/suspicious/noConfusingVoidType: Express middleware legitimately returns void or Response
  Promise<void | Response> {
    const time = Date.now();
    this.logger?.verbose(`Parsing request`);

    const { requestParser } = this.app.getConfig('http') as typeof ThttpConfig;
    // Config defaults bound unauthenticated uploads; explicit per-mount params win.
    const {
      mediaTypes,
      maxMultipartBodySize: configuredMultipartBodySize,
      maxMultipartHeaderSize,
      ...parserOptions
    } = {
      ...requestParser,
      ...this.params,
    };
    const mediaType = normalizeContentType(req.headers?.['content-type']);
    const mapped = findBodyFormat(mediaType, mediaTypes);
    const isJson =
      mapped === 'json' ||
      (!mapped &&
        (mediaType === 'application/json' || mediaType?.endsWith('+json')));
    const isMultipart =
      !mapped &&
      (mediaType === 'multipart/form-data' ||
        mediaType === 'multipart/related');
    const isOctetStream = !mapped && mediaType === 'application/octet-stream';

    // Formidable 3.5.4 converts each JSON chunk with String(chunk), which can
    // corrupt valid UTF-8 split between chunks. Decode the bounded request as
    // a stream and parse it once for built-in and mapped JSON media types.
    if (isJson) {
      const contentLengthHeader = req.headers?.['content-length'];
      const declaredLength = Number(contentLengthHeader);
      const hasNoBody =
        (contentLengthHeader !== undefined &&
          Number.isFinite(declaredLength) &&
          declaredLength === 0) ||
        (contentLengthHeader === undefined &&
          req.headers?.['transfer-encoding'] === undefined);
      if (hasNoBody) {
        req.body = { ...(req.body || {}) };
        return next();
      }

      const maxJsonBodySize =
        typeof parserOptions.maxFieldsSize === 'number'
          ? parserOptions.maxFieldsSize
          : defaultJsonBodySize;
      if (Number.isFinite(declaredLength) && declaredLength > maxJsonBodySize) {
        this.logger?.error(
          `Request body ${declaredLength}B exceeds maxFieldsSize ${maxJsonBodySize}B`,
        );
        res.setHeader('Connection', 'close');
        return next(this.#entityTooLarge(req));
      }
      let fields: Record<string, unknown>;
      try {
        const body = await readJsonBody(req, maxJsonBodySize);
        fields = JSON.parse(body);
      } catch (err) {
        // Do not include parser errors in logs: JSON error messages can quote
        // attacker-controlled request text.
        this.logger?.error('Parsing failed');
        if (err instanceof RequestBodyTooLargeError) {
          res.setHeader('Connection', 'close');
          return next(this.#entityTooLarge(req));
        }
        return next(this.#malformedBody(req));
      }
      req.body = { ...(req.body || {}), ...fields };
      this.logger?.verbose(`Parsing json request DONE ${Date.now() - time}ms`);
      return next();
    }

    // Formidable's default plugins inspect the entire header. Select one for
    // known media types so parameter text cannot switch the parser.
    const plugin = mapped
      ? asMediaType(querystring, 'application/x-www-form-urlencoded')
      : isMultipart
        ? multipart
        : mediaType === 'application/x-www-form-urlencoded'
          ? querystring
          : isOctetStream
            ? octetstream
            : undefined;
    const form = formidable({
      ...parserOptions,
      ...(plugin ? { enabledPlugins: [plugin] } : {}),
    });

    // Unknown media types retain the v5 fallback. An octet-stream body is one
    // file, but Formidable checks file limits only on multipart parts.
    const {
      maxFileSize,
      maxTotalFileSize,
      maxFieldsSize,
      maxFiles,
      maxFields,
    } = (
      form as unknown as {
        options: {
          maxFileSize: number;
          maxTotalFileSize: number;
          maxFieldsSize: number;
          maxFiles: number;
          maxFields: number;
        };
      }
    ).options;
    const limitName = isMultipart
      ? 'maxMultipartBodySize'
      : isOctetStream
        ? 'maxFileSize'
        : 'maxFieldsSize';
    const multipartOverhead = Math.min(
      maxMultipartOverhead,
      Math.max(0, maxFiles + maxFields) * multipartPartOverhead,
    );
    const derivedMultipartBodySize =
      Math.max(0, maxTotalFileSize) +
      Math.max(0, maxFieldsSize) +
      multipartOverhead;
    const maxBodySize = isMultipart
      ? typeof configuredMultipartBodySize === 'number' &&
        Number.isFinite(configuredMultipartBodySize) &&
        configuredMultipartBodySize >= 0
        ? configuredMultipartBodySize
        : derivedMultipartBodySize
      : isOctetStream
        ? Math.min(maxFileSize, maxTotalFileSize)
        : typeof parserOptions.maxFieldsSize === 'number'
          ? parserOptions.maxFieldsSize
          : defaultJsonBodySize;
    let bodyTooLarge = false;
    const declaredLength = Number(req.headers?.['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > maxBodySize) {
      this.logger?.error(
        `Request body ${declaredLength}B exceeds ${limitName} ${maxBodySize}B`,
      );
      // Close after the 413 instead of draining the unread body.
      res.setHeader('Connection', 'close');
      return next(this.#entityTooLarge(req));
    }
    // Also guard chunked bodies. Pausing (not destroying) the request keeps
    // the socket writable so the client receives 413 and the connection closes.
    let rejectOversized: (reason: Error) => void = () => {};
    const oversized = new Promise<never>((_resolve, reject) => {
      rejectOversized = reject;
    });
    const rejectLargeBody = () => {
      if (bodyTooLarge) {
        return;
      }
      bodyTooLarge = true;
      req.pause();
      rejectOversized(new RequestBodyTooLargeError());
    };
    form.on('progress', (bytesReceived: number) => {
      if (bytesReceived > maxBodySize) {
        rejectLargeBody();
      }
    });
    limitPartHeaders(
      form,
      Number.isFinite(maxMultipartHeaderSize) && maxMultipartHeaderSize >= 0
        ? maxMultipartHeaderSize
        : 16 * 1024,
      rejectLargeBody,
    );

    // Track every temp file formidable opens (via fileBegin, so a file that
    // later errors mid-write is tracked too) and unlink them once the response
    // is done — on 'finish' (success) and 'close' (aborted). Without this,
    // spooled files accumulate in the temp dir forever → disk exhaustion.
    const openedFiles: Array<{ filepath: string }> = [];
    form.on('fileBegin', (_name, file) => {
      openedFiles.push(file as unknown as { filepath: string });
      // Formidable handles a temp-file write error (disk full, missing
      // uploadDir) for multipart parts only; for an octet-stream body it was
      // an uncaught error that crashed the process. Fail the parse instead.
      if (isOctetStream) {
        (
          file as unknown as {
            on(event: 'error', listener: (err: Error) => void): void;
          }
        ).on('error', (err) => form.emit('error', err));
      }
    });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) {
        return;
      }
      cleaned = true;
      for (const file of openedFiles) {
        unlink(file.filepath).catch(() => {});
      }
    };
    res.once('finish', cleanup);
    res.once('close', cleanup);

    let fields: formidable.Fields<string>;
    let files: formidable.Files<string>;
    try {
      [fields, files] = await Promise.race([form.parse(req), oversized]);
      // Pausing the stream cannot cancel a chunk already inside the parser.
      // Even if that chunk completes parsing, an oversized body must not advance.
      if (bodyTooLarge) {
        throw new Error(`Request body exceeds ${limitName}`);
      }
    } catch (err) {
      // Formidable errors may include client-controlled parser text.
      this.logger?.error('Parsing failed');
      // formidable tags limit-exceeded errors (file/field size, file/field
      // count) with httpCode 413; our own body and header size guards set
      // `bodyTooLarge`. Everything else (bad content type / length) stays a 400.
      if (bodyTooLarge || (err as { httpCode?: number })?.httpCode === 413) {
        if (bodyTooLarge) {
          // The rest of the body stays unread; close rather than drain it.
          res.setHeader('Connection', 'close');
        }
        return next(this.#entityTooLarge(req));
      }
      return next(this.#malformedBody(req));
    }
    this.logger?.verbose(
      `Parsing multipart/formdata request DONE ${Date.now() - time}ms`,
    );

    // formidable wraps multipart/urlencoded fields in arrays (one entry per
    // occurrence) while json keeps the parsed shape. Collapse single-element
    // arrays for the array-wrapping types so a single value lands as a scalar
    // (matching json) — fixes consumers like GetUserByToken that do
    // `token.replace(...)`. Repeated keys stay arrays; json is left untouched;
    // files are not normalized.
    const arrayWrapped =
      (form as unknown as { type?: string }).type === 'multipart' ||
      (form as unknown as { type?: string }).type === 'urlencoded';
    const normalizedFields = arrayWrapped
      ? Object.fromEntries(
          Object.entries(fields).map(([key, value]) =>
            Array.isArray(value) && value.length === 1
              ? [key, value[0]]
              : [key, value],
          ),
        )
      : fields;

    // Formidable lists a field's files as their writes finish; keep the order
    // they were sent, which is the order they began.
    for (const list of Object.values(files)) {
      list?.sort((a, b) => openedFiles.indexOf(a) - openedFiles.indexOf(b));
    }

    req.body = {
      // todo avoid body in next versions
      ...(req.body || {}),
      ...normalizedFields,
      ...files,
    };
    return next();
  }

  #entityTooLarge(req: FrameworkRequest) {
    return new HttpError(413, {
      code: FRAMEWORK_ERROR_CODES.payloadTooLarge,
      message: this.translate(
        req,
        'middleware.requestParser.entityTooLarge',
        'Request entity too large. Your upload exceeds the allowed size or count limits.',
      ),
    });
  }

  #malformedBody(req: FrameworkRequest) {
    return new HttpError(400, {
      code: FRAMEWORK_ERROR_CODES.malformedBody,
      message: this.translate(
        req,
        'middleware.requestParser.parseError',
        `Error to parse your request. You provided invalid content type or content-length. Please check your request headers and content type.`,
      ),
    });
  }
}

export default RequestParser;
