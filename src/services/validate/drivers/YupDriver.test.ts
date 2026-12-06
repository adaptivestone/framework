import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  array,
  boolean,
  date,
  lazy,
  mixed,
  number,
  object,
  ref,
  string,
} from 'yup';
import { ValidationError } from '../ValidationError.ts';
import { yupDriver } from './YupDriver.ts';

// biome-ignore lint/suspicious/noExplicitAny: assertions read a loosely-typed JSON Schema
type AnyJson = any;

describe('yupDriver.toJsonSchema', () => {
  it('maps an object schema with required + scalar fields', () => {
    const schema = object({
      name: string().required(),
      age: number().integer(),
      agree: boolean(),
    });

    const json = yupDriver.toJsonSchema?.(schema);

    assert.deepStrictEqual(json, {
      type: 'object',
      properties: {
        name: { type: 'string' },
        age: { type: 'integer' },
        agree: { type: 'boolean' },
      },
      required: ['name'],
    });
  });

  it('maps arrays via innerType and enums via oneOf', () => {
    const schema = object({
      tags: array(string()),
      role: string().oneOf(['admin', 'user']),
    });

    const json = yupDriver.toJsonSchema?.(schema) as AnyJson;

    assert.deepStrictEqual(json.properties.tags, {
      type: 'array',
      items: { type: 'string' },
    });
    assert.deepStrictEqual(json.properties.role, {
      type: 'string',
      enum: ['admin', 'user'],
    });
  });

  it('carries meta.description and maps date → date-time', () => {
    const schema = object({
      created: date(),
      name: string().meta({ description: 'the name' }),
    });

    const json = yupDriver.toJsonSchema?.(schema) as AnyJson;

    assert.deepStrictEqual(json.properties.created, {
      type: 'string',
      format: 'date-time',
    });
    assert.strictEqual(json.properties.name.description, 'the name');
  });

  it('represents nullable as a [type, null] union by default (OAS 3.1)', () => {
    const schema = object({ nick: string().nullable() });

    const json = yupDriver.toJsonSchema?.(schema) as AnyJson;

    assert.deepStrictEqual(json.properties.nick.type, ['string', 'null']);
  });

  it('returns null for a non-yup value (no describe)', () => {
    assert.strictEqual(yupDriver.toJsonSchema?.({}), null);
  });

  it('maps string bounds, formats and a pattern', () => {
    const schema = object({
      name: string().min(2).max(50),
      email: string().email(),
      site: string().url(),
      id: string().uuid(),
      code: string().matches(/^[A-Z]{3}$/),
    });

    const json = yupDriver.toJsonSchema?.(schema) as AnyJson;

    assert.deepStrictEqual(json.properties, {
      name: { type: 'string', minLength: 2, maxLength: 50 },
      // yup checks these formats with its own regexes; only `format` is emitted.
      email: { type: 'string', format: 'email' },
      site: { type: 'string', format: 'uri' },
      id: { type: 'string', format: 'uuid' },
      code: { type: 'string', pattern: '^[A-Z]{3}$' },
    });
  });

  it('maps inclusive and exclusive number bounds, incl. positive()', () => {
    const schema = object({
      qty: number().integer().min(1).max(10),
      price: number().moreThan(0).lessThan(1000),
      count: number().integer().positive(),
      debt: number().negative(),
    });

    const json = yupDriver.toJsonSchema?.(schema) as AnyJson;

    assert.deepStrictEqual(json.properties, {
      qty: { type: 'integer', minimum: 1, maximum: 10 },
      price: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 1000 },
      count: { type: 'integer', exclusiveMinimum: 0 },
      debt: { type: 'number', exclusiveMaximum: 0 },
    });
  });

  it('maps array bounds', () => {
    const schema = object({ tags: array(string()).min(1).max(100) });

    const json = yupDriver.toJsonSchema?.(schema) as AnyJson;

    assert.deepStrictEqual(json.properties.tags, {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      maxItems: 100,
    });
  });

  it('maps an exact length to both bounds', () => {
    const schema = object({
      pin: string().length(4),
      pair: array(number()).length(2),
      // The tighter bound wins whatever the call order.
      code: string().length(5).min(3).max(8),
    });

    const json = yupDriver.toJsonSchema?.(schema) as AnyJson;

    assert.deepStrictEqual(json.properties, {
      pin: { type: 'string', minLength: 4, maxLength: 4 },
      pair: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
      },
      code: { type: 'string', minLength: 5, maxLength: 5 },
    });
  });

  it('leaves out a bound that is not a plain number (ref, custom test)', () => {
    const schema = object({
      low: number(),
      high: number().min(ref('low')).max(100),
      name: string().max(ref('$maxLength')),
      size: number().test('max', 'too big', () => true),
      half: string().min(1.5),
    });

    const json = yupDriver.toJsonSchema?.(schema) as AnyJson;

    assert.deepStrictEqual(json.properties.high, {
      type: 'number',
      maximum: 100,
    });
    assert.deepStrictEqual(json.properties.name, { type: 'string' });
    assert.deepStrictEqual(json.properties.size, { type: 'number' });
    // `minLength` takes a whole count only.
    assert.deepStrictEqual(json.properties.half, { type: 'string' });
  });

  it('leaves out the pattern of a regex with flags', () => {
    const schema = object({ code: string().matches(/^abc$/i) });

    const json = yupDriver.toJsonSchema?.(schema) as AnyJson;

    assert.deepStrictEqual(json.properties.code, { type: 'string' });
  });

  it('leaves out a pattern that is invalid in Unicode mode', () => {
    const schema = object({
      // biome-ignore lint/complexity/noUselessEscapeInRegex: Unicode mode rejects `\-`
      phone: string().matches(/^\d{3}\-\d{4}$/),
      digits: string().matches(/^\d+$/),
    });

    const json = yupDriver.toJsonSchema?.(schema) as AnyJson;

    assert.deepStrictEqual(json.properties, {
      phone: { type: 'string' },
      digits: { type: 'string', pattern: '^\\d+$' },
    });
  });
});

const rejection = (schema: unknown, data: unknown) =>
  yupDriver.validate(schema, data).then(
    () => assert.fail('expected the validation to reject'),
    (e: unknown) => e,
  );

describe('yupDriver.validate', () => {
  it('keeps the values that ref() resolves out of issue params', async () => {
    const schema = object({
      password: string(),
      repeatPassword: string().oneOf([ref('password')]),
      old: string(),
      next: string().notOneOf([ref('old')]),
    });

    const err = await rejection(schema, {
      password: 'secret-pw',
      repeatPassword: 'typo-pw',
      old: 'old-pw',
      next: 'old-pw',
    });

    assert.ok(ValidationError.isValidationError(err));
    assert.doesNotMatch(JSON.stringify(err.issues), /secret-pw|typo-pw|old-pw/);
    // `values` describes the ref, so messages still render.
    assert.deepStrictEqual(
      err.issues.map((issue) => issue.params),
      [
        { label: undefined, path: 'repeatPassword', values: 'Ref(password)' },
        { label: undefined, path: 'next', values: 'Ref(old)' },
      ],
    );
  });

  it('answers an array or object in a transformed string field with type issues', async () => {
    const schema = object({
      phone: string().trim().required(),
      email: string().lowercase(),
      age: number(),
    });

    const err = await rejection(schema, {
      phone: ['555'],
      email: { a: 1 },
      age: '42',
    });

    assert.ok(ValidationError.isValidationError(err));
    // Only the array/object type errors: `age: '42'` casts outside strict mode.
    assert.deepStrictEqual(
      err.issues.map((issue) => issue.path),
      [['phone'], ['email']],
    );
    for (const issue of err.issues) {
      assert.ok(issue.params && !('value' in issue.params));
    }
  });

  it('rethrows the original error when a custom test throws', async () => {
    let calls = 0;
    const schema = object({
      phone: string()
        .trim()
        .test('lookup', 'lookup failed', () => {
          calls += 1;
          throw new Error(`outage ${calls}`);
        }),
    });

    const err = await rejection(schema, { phone: '555' });

    assert.ok(err instanceof Error);
    assert.strictEqual(err.message, 'outage 1');
    // Not a TypeError, so no strict re-check runs the lookup again.
    assert.strictEqual(calls, 1);
  });

  it('rethrows the original TypeError when no array or object caused it', async () => {
    let calls = 0;
    const schema = object({
      phone: string().test('lookup', 'lookup failed', () => {
        calls += 1;
        throw new TypeError(`fetch failed ${calls}`);
      }),
    });

    const err = await rejection(schema, { phone: '555' });

    assert.ok(err instanceof TypeError);
    assert.strictEqual(err.message, 'fetch failed 1');
  });

  it('strips an unknown key named like an Object.prototype member', async () => {
    const schema = object({ a: string().required() });

    for (const key of [
      'constructor',
      'toString',
      'valueOf',
      'hasOwnProperty',
      '__proto__',
    ]) {
      // JSON.parse, as a request body arrives: `__proto__` is an own key.
      const data = JSON.parse(`{"a":"x","extra":1,"${key}":1}`);
      assert.deepStrictEqual(
        await yupDriver.validate(schema, data),
        { a: 'x' },
        key,
      );
    }
  });

  it('strips such keys in nested objects, arrays and lazy schemas', async () => {
    const schema = object({
      meta: object({ b: string() }),
      items: array(object({ c: string() })),
      later: lazy(() => object({ d: string() })),
      any: mixed(),
    });

    const result = await yupDriver.validate(
      schema,
      JSON.parse(
        '{"meta":{"b":"1","toString":1},"items":[{"c":"2","constructor":1}],' +
          '"later":{"d":"3","valueOf":1},"any":{"constructor":1}}',
      ),
    );

    // `mixed()` takes any value as is, so its object keeps the key.
    assert.deepStrictEqual(result, {
      meta: { b: '1' },
      items: [{ c: '2' }],
      later: { d: '3' },
      any: { constructor: 1 },
    });
  });

  it('leaves an array without an item schema as it is', async () => {
    const schema = object({ list: array() });

    assert.deepStrictEqual(
      await yupDriver.validate(
        schema,
        JSON.parse('{"list":[{"constructor":1}],"constructor":1}'),
      ),
      { list: [{ constructor: 1 }] },
    );
  });

  it('rethrows the original TypeError when a lazy schema cannot resolve', async () => {
    const schema = object({
      a: lazy((value) => {
        if (typeof value !== 'string') {
          throw new TypeError('not a string');
        }
        return string();
      }),
    });

    const err = await rejection(schema, { a: 1, constructor: 1 });

    assert.ok(err instanceof TypeError);
    assert.strictEqual(err.message, 'not a string');
  });

  it('keeps a field the schema declares under such a name', async () => {
    const schema = object({ toString: string().required() });

    assert.deepStrictEqual(
      await yupDriver.validate(
        schema,
        JSON.parse('{"toString":"x","constructor":1}'),
      ),
      { toString: 'x' },
    );
  });

  it('still answers type issues when such a key comes with them', async () => {
    const schema = object({ phone: string().trim().required() });

    const err = await rejection(
      schema,
      JSON.parse('{"phone":["555"],"constructor":1}'),
    );

    assert.ok(ValidationError.isValidationError(err));
    assert.deepStrictEqual(
      err.issues.map((issue) => issue.path),
      [['phone']],
    );
  });

  it('still trims a valid string', async () => {
    const schema = object({ phone: string().trim().required() });

    assert.deepStrictEqual(
      await yupDriver.validate(schema, { phone: ' 555 ' }),
      { phone: '555' },
    );
  });
});
