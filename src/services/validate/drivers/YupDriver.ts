import type {
  JsonSchema,
  StandardSchemaV1,
  ValidationIssue,
  ValidatorDriver,
} from '../types.ts';
import { ValidationError } from '../ValidationError.ts';

/**
 * Yup-vendor driver. Handles `body['~standard'].vendor === 'yup'`.
 *
 * Two yup-specific behaviors that the generic Standard Schema driver
 * doesn't cover:
 *
 * 1. **Strip unknown.** Yup's `~standard.validate(data)` does NOT strip
 *    unknown fields. Today's framework calls `cast(data, {stripUnknown: true})`
 *    explicitly. To preserve that behavior — and avoid a security
 *    regression in handlers that spread `req.appInfo.request` into
 *    `Model.create(...)` — this driver calls yup's native validate with
 *    `{ stripUnknown: true, abortEarly: false }` directly. One call:
 *    validates + casts + strips, throws on issues.
 *
 * 2. **Error translation.** Yup throws its own `ValidationError` with
 *    `.inner[]` (one entry per failed field) and `.errors[]` (messages).
 *    We translate to the framework's `ValidationError` via duck-typing
 *    (no top-level yup import — keeps the framework runtime decoupled).
 */
export const yupDriver: ValidatorDriver = {
  canHandle(body: unknown): boolean {
    return (
      typeof body === 'object' &&
      body !== null &&
      '~standard' in body &&
      (body as StandardSchemaV1)['~standard']?.vendor === 'yup'
    );
  },

  async validate(body: unknown, data: unknown): Promise<unknown> {
    return validateYup(body as YupSchemaLike, data, true);
  },

  toJsonSchema(body: unknown): JsonSchema | null {
    const describe = (body as { describe?: () => YupDescription }).describe;
    if (typeof describe !== 'function') {
      return null;
    }
    try {
      return describeToJsonSchema(describe.call(body));
    } catch {
      // A non-introspectable yup shape (custom test, exotic transform) should
      // degrade to a placeholder upstream, never throw mid-generation.
      return null;
    }
  },
};

type YupSchemaLike = {
  validate: (
    data: unknown,
    opts: { stripUnknown?: boolean; abortEarly: boolean; strict?: boolean },
  ) => Promise<unknown>;
};

async function validateYup(
  schema: YupSchemaLike,
  data: unknown,
  mayStripInherited: boolean,
): Promise<unknown> {
  try {
    return await schema.validate(data, {
      stripUnknown: true,
      abortEarly: false,
    });
  } catch (e: unknown) {
    if (isYupValidationError(e)) {
      throw fromYupError(e);
    }
    if (e instanceof TypeError) {
      if (mayStripInherited) {
        const stripped = stripInheritedKeys(schema, data, undefined);
        if (stripped !== data) {
          return validateYup(schema, stripped, false);
        }
      }
      throw (await shapeTypeErrors(schema, data)) ?? e;
    }
    throw e;
  }
}

/**
 * Yup looks an object's keys up in the schema's fields with a plain property
 * read, so an unknown key named like an `Object.prototype` member
 * (`constructor`, `toString`, `__proto__`, …) finds the inherited member and
 * throws a `TypeError`. Drop such keys where the schema is an object schema
 * that does not declare them, as `stripUnknown` would. Returns `value` itself
 * when nothing was dropped.
 */
function stripInheritedKeys(
  schema: unknown,
  value: unknown,
  parent: unknown,
): unknown {
  const resolved = resolveSchema(schema, value, parent);
  if (Array.isArray(value)) {
    const inner = (resolved as { innerType?: unknown } | undefined)?.innerType;
    if (inner === undefined) {
      return value;
    }
    let changed = false;
    const items = value.map((item) => {
      const next = stripInheritedKeys(inner, item, value);
      changed ||= next !== item;
      return next;
    });
    return changed ? items : value;
  }
  const fields = (resolved as { fields?: Record<string, unknown> } | undefined)
    ?.fields;
  if (
    fields === undefined ||
    typeof fields !== 'object' ||
    !isArrayOrPlainObject(value)
  ) {
    return value;
  }
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (Object.hasOwn(fields, key)) {
      const next = stripInheritedKeys(fields[key], item, value);
      changed ||= next !== item;
      out[key] = next;
    } else if (key in Object.prototype) {
      changed = true;
    } else {
      out[key] = item;
    }
  }
  return changed ? out : value;
}

/**
 * The concrete schema for `value` (lazy and conditional schemas resolve), or
 * `undefined` when it cannot be resolved; nothing is dropped below it then.
 */
function resolveSchema(
  schema: unknown,
  value: unknown,
  parent: unknown,
): unknown {
  try {
    return (schema as { resolve: (o: object) => unknown }).resolve({
      value,
      parent,
    });
  } catch {
    return undefined;
  }
}

interface YupValidationErrorShape {
  name: string;
  message: string;
  path?: string;
  type?: string;
  value?: unknown;
  errors?: string[];
  inner?: YupValidationErrorShape[];
  params?: Record<string, unknown>;
}

/**
 * A transform that assumes its type (`string().trim()`, `.lowercase()`) throws
 * a `TypeError` when a client sends an array or object. Re-check without
 * transforms: type errors on such values become a `ValidationError`. Anything
 * else (e.g. a `.test()` that throws again) yields `undefined`, so the caller
 * rethrows its original error.
 */
async function shapeTypeErrors(
  schema: YupSchemaLike,
  data: unknown,
): Promise<ValidationError | undefined> {
  try {
    await schema.validate(data, { strict: true, abortEarly: false });
  } catch (e: unknown) {
    if (!isYupValidationError(e)) {
      return undefined;
    }
    // Strict mode also rejects castable input (`'42'` for `number()`), so keep
    // only the values no cast accepts.
    const inner = (e.inner ?? []).filter(
      (issue) =>
        issue.type === 'typeError' && isArrayOrPlainObject(issue.value),
    );
    if (inner.length > 0) {
      return fromYupError({ ...e, inner });
    }
  }
  return undefined;
}

function isArrayOrPlainObject(value: unknown): boolean {
  if (Array.isArray(value)) {
    return true;
  }
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isYupValidationError(e: unknown): e is YupValidationErrorShape {
  return (
    typeof e === 'object' &&
    e !== null &&
    (e as { name?: unknown }).name === 'ValidationError' &&
    Array.isArray((e as { inner?: unknown }).inner)
  );
}

function fromYupError(e: YupValidationErrorShape): ValidationError {
  const issues: ValidationIssue[] = [];
  const inners = Array.isArray(e.inner) && e.inner.length > 0 ? e.inner : [e];

  for (const inner of inners) {
    const path: ValidationIssue['path'] = inner.path ? [inner.path] : undefined;
    const messages = Array.isArray(inner.errors)
      ? inner.errors
      : [inner.message];
    const params = sanitizeParams(inner.params);
    for (const message of messages) {
      issues.push({ message, path, params });
    }
  }

  return new ValidationError(issues);
}

/**
 * Drop submitted input from yup's `params`. Yup echoes the offending value in
 * `value`/`originalValue`, and `oneOf`/`notOneOf` put the values a `ref()`
 * resolves to (e.g. the password a `repeatPassword` must match) in `resolved`;
 * surfacing them on `.issues` would leak input into anything that logs issues.
 * `spec`/`disableStackTrace` are schema internals. The interpolation params
 * (`min`, `max`, `length`, `values`, …) are kept so i18n placeholders resolve.
 */
function sanitizeParams(
  params?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!params) {
    return undefined;
  }
  const { value, originalValue, resolved, spec, disableStackTrace, ...safe } =
    params;
  return safe;
}

// ── yup `describe()` → JSON Schema (draft 2020-12, for OpenAPI 3.1) ────────────
// Standard Schema carries no shape, so the yup driver introspects via yup's own
// `schema.describe()` (sync). Covers the common cases; un-mappable shapes fall
// back to a permissive `{}` so generation never breaks.

interface YupTest {
  name?: string;
  params?: Record<string, unknown>;
}

interface YupDescription {
  type: string;
  label?: string;
  meta?: Record<string, unknown> | null;
  oneOf?: unknown[];
  nullable?: boolean;
  optional?: boolean;
  default?: unknown;
  tests?: YupTest[];
  fields?: Record<string, YupDescription>;
  innerType?: YupDescription | YupDescription[];
}

function describeToJsonSchema(desc: YupDescription): JsonSchema {
  const schema = mapYupType(desc);
  if (Array.isArray(desc.oneOf) && desc.oneOf.length > 0) {
    schema.enum = [...desc.oneOf];
  }
  // yup stamps every object with `default: {}` — an artifact, not author intent.
  // Keep meaningful scalar/array defaults; drop the container noise.
  if (desc.default !== undefined && desc.type !== 'object') {
    schema.default = desc.default;
  }
  const description =
    desc.meta && typeof desc.meta.description === 'string'
      ? desc.meta.description
      : desc.label;
  if (description) {
    schema.description = description;
  }
  return applyNullable(schema, desc);
}

function mapYupType(desc: YupDescription): JsonSchema {
  switch (desc.type) {
    case 'object': {
      const properties: Record<string, JsonSchema> = {};
      const required: string[] = [];
      for (const [key, field] of Object.entries(desc.fields ?? {})) {
        properties[key] = describeToJsonSchema(field);
        if (isRequired(field)) {
          required.push(key);
        }
      }
      const out: JsonSchema = { type: 'object', properties };
      if (required.length > 0) {
        out.required = required;
      }
      return out;
    }
    case 'array': {
      const inner = Array.isArray(desc.innerType)
        ? desc.innerType[0]
        : desc.innerType;
      return {
        type: 'array',
        items: inner ? describeToJsonSchema(inner) : {},
        ...countBounds(desc, 'minItems', 'maxItems'),
      };
    }
    case 'string':
      return {
        type: 'string',
        ...countBounds(desc, 'minLength', 'maxLength'),
        ...stringFormat(desc),
      };
    case 'number':
      return {
        type: hasTest(desc, 'integer') ? 'integer' : 'number',
        ...numberBounds(desc),
      };
    case 'boolean':
      return { type: 'boolean' };
    case 'date':
      return { type: 'string', format: 'date-time' };
    case 'file':
      return { type: 'string', format: 'binary' };
    default:
      // 'mixed', 'lazy', 'tuple', or unknown → permissive (any).
      return {};
  }
}

function isRequired(desc: YupDescription): boolean {
  if (desc.optional === false) {
    return true;
  }
  return hasTest(desc, 'required') || hasTest(desc, 'defined');
}

function hasTest(desc: YupDescription, name: string): boolean {
  return testsOf(desc).some((t) => t?.name === name);
}

function testsOf(desc: YupDescription): YupTest[] {
  return Array.isArray(desc.tests) ? desc.tests : [];
}

/**
 * String/array `min`/`max`/`length` tests → count bounds. A bound that is not
 * a whole, non-negative number (a `ref()`) is left out; with `length` and
 * `min`/`max` together, the tighter bound wins.
 */
function countBounds(
  desc: YupDescription,
  minKey: string,
  maxKey: string,
): JsonSchema {
  let min: number | undefined;
  let max: number | undefined;
  for (const test of testsOf(desc)) {
    const name = test?.name;
    if (name !== 'min' && name !== 'max' && name !== 'length') {
      continue;
    }
    const value = test.params?.[name];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      continue;
    }
    if (name !== 'max') {
      min = Math.max(min ?? value, value);
    }
    if (name !== 'min') {
      max = Math.min(max ?? value, value);
    }
  }
  const out: JsonSchema = {};
  if (min !== undefined) {
    out[minKey] = min;
  }
  if (max !== undefined) {
    out[maxKey] = max;
  }
  return out;
}

/**
 * Number `min`/`max` tests → `minimum`/`maximum`. `moreThan`/`lessThan` (and
 * `positive`/`negative`) are the same tests with `more`/`less` params, so they
 * map to the exclusive keywords. A non-finite bound (a `ref()`) is left out.
 */
function numberBounds(desc: YupDescription): JsonSchema {
  const out: JsonSchema = {};
  const set = (key: string, value: unknown) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    }
  };
  for (const test of testsOf(desc)) {
    if (test?.name === 'min') {
      set('minimum', test.params?.min);
      set('exclusiveMinimum', test.params?.more);
    } else if (test?.name === 'max') {
      set('maximum', test.params?.max);
      set('exclusiveMaximum', test.params?.less);
    }
  }
  return out;
}

const STRING_FORMATS = new Map([
  ['email', 'email'],
  ['url', 'uri'],
  ['uuid', 'uuid'],
]);

/**
 * `email()`/`url()`/`uuid()` → `format` (their built-in regexes are not
 * emitted); `matches()` → `pattern`. A regex with flags gets no `pattern`,
 * which cannot carry them, nor does one that is invalid in Unicode mode.
 * `describe()` lists only the first `matches()`.
 */
function stringFormat(desc: YupDescription): JsonSchema {
  const out: JsonSchema = {};
  for (const test of testsOf(desc)) {
    const format = STRING_FORMATS.get(test?.name ?? '');
    if (format) {
      out.format = format;
    }
    const regex = test?.params?.regex;
    if (
      test?.name === 'matches' &&
      regex instanceof RegExp &&
      !regex.flags &&
      isUnicodePattern(regex.source)
    ) {
      out.pattern = regex.source;
    }
  }
  return out;
}

/** JSON Schema tools compile `pattern` in Unicode mode, which rejects `\-`. */
function isUnicodePattern(source: string): boolean {
  try {
    new RegExp(source, 'u');
    return true;
  } catch {
    return false;
  }
}

// draft 2020-12: a nullable scalar becomes a `[type, 'null']` union.
function applyNullable(schema: JsonSchema, desc: YupDescription): JsonSchema {
  if (!desc.nullable) {
    return schema;
  }
  if (typeof schema.type === 'string') {
    return { ...schema, type: [schema.type, 'null'] };
  }
  return schema;
}
