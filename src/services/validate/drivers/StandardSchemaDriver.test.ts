import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import i18next from 'i18next';
import { mixed } from 'yup';
import { z } from 'zod';
import { assertMatchObject } from '../../../tests/assertions.ts';
import { defineSchema } from '../defineSchema.ts';
import type { StandardSchemaV1, ValidationIssue } from '../types.ts';
import { translateIssues, ValidationError } from '../ValidationError.ts';
import { standardSchemaDriver } from './StandardSchemaDriver.ts';

// biome-ignore lint/suspicious/noExplicitAny: assertions read a loosely-typed JSON Schema
type AnyJson = any;

describe('standardSchemaDriver.toJsonSchema', () => {
  it('converts a zod schema via native z.toJSONSchema', async () => {
    const schema = z.object({
      email: z.string().email(),
      age: z.number().int().min(0).max(120).optional(),
    });

    const json = (await standardSchemaDriver.toJsonSchema?.(schema)) as AnyJson;

    assert.strictEqual(json.type, 'object');
    assertMatchObject(json.properties.email, {
      type: 'string',
      format: 'email',
    });
    assertMatchObject(json.properties.age, {
      type: 'integer',
      minimum: 0,
      maximum: 120,
    });
    assert.deepStrictEqual(json.required, ['email']);
  });

  it('exports request input shapes for transforms', async () => {
    const schema = z.object({
      count: z.string().transform((value) => Number(value)),
    });

    const json = (await standardSchemaDriver.toJsonSchema?.(schema)) as AnyJson;

    assert.deepStrictEqual(json.properties.count, { type: 'string' });
  });

  it('exports coerced dates as date-time strings', async () => {
    const schema = z.object({ startsAt: z.coerce.date() });

    const json = (await standardSchemaDriver.toJsonSchema?.(schema)) as AnyJson;

    assert.deepStrictEqual(json.properties.startsAt, {
      type: 'string',
      format: 'date-time',
    });
  });

  it('degrades unrepresentable zod inputs instead of throwing', async () => {
    const schema = z.object({ payload: z.instanceof(Uint8Array) });

    const json = (await standardSchemaDriver.toJsonSchema?.(schema)) as AnyJson;

    assert.deepStrictEqual(json.properties.payload, {});
  });

  it('prefers a native .toJsonSchema() method when present (arktype-style)', async () => {
    const sentinel = { type: 'string', format: 'custom' };
    const schema = {
      '~standard': {
        version: 1,
        vendor: 'custom',
        validate: () => ({ value: '' }),
      },
      toJsonSchema: () => sentinel,
    } as unknown as StandardSchemaV1;

    const json = await standardSchemaDriver.toJsonSchema?.(schema);

    assert.strictEqual(json, sentinel);
  });

  it('exports an explicit JSON Schema from defineSchema as a defensive copy', async () => {
    const sentinel = {
      type: 'object',
      properties: { page: { type: 'number' } },
    };
    const schema = defineSchema<{ page?: number }>(() => ({ value: {} }), {
      jsonSchema: sentinel,
    });

    const json = (await standardSchemaDriver.toJsonSchema?.(schema)) as AnyJson;

    assert.deepStrictEqual(json, sentinel);
    assert.notStrictEqual(json, sentinel);

    json.properties.page.type = 'mutated';
    const fresh = await standardSchemaDriver.toJsonSchema?.(schema);
    assert.deepStrictEqual(fresh, sentinel);
  });

  it('returns null for a vendor with no introspection (e.g. valibot-like)', async () => {
    const schema = {
      '~standard': {
        version: 1,
        vendor: 'valibot',
        validate: () => ({ value: '' }),
      },
    } as unknown as StandardSchemaV1;

    assert.strictEqual(await standardSchemaDriver.toJsonSchema?.(schema), null);
  });
});

async function issuesOf(
  schema: unknown,
  data: unknown,
): Promise<ValidationIssue[]> {
  try {
    await standardSchemaDriver.validate(schema, data);
  } catch (err) {
    if (ValidationError.isValidationError(err)) {
      return err.issues;
    }
    throw err;
  }
  assert.fail('expected a ValidationError');
}

async function paramsOf(schema: unknown, data: unknown): Promise<unknown[]> {
  return (await issuesOf(schema, data)).map((issue) => issue.params);
}

/** A Standard Schema validator that always fails with the given issues. */
function failingSchema(
  vendor: string,
  issues: ReadonlyArray<StandardSchemaV1.Issue & Record<string, unknown>>,
): StandardSchemaV1 {
  return { '~standard': { version: 1, vendor, validate: () => ({ issues }) } };
}

describe('standardSchemaDriver.validate — zod issue params', () => {
  it('names inclusive bounds min/max, as yup does', async () => {
    assert.deepStrictEqual(await paramsOf(z.string().min(2), 'a'), [
      { min: 2 },
    ]);
    assert.deepStrictEqual(await paramsOf(z.string().max(3), 'abcd'), [
      { max: 3 },
    ]);
    assert.deepStrictEqual(await paramsOf(z.number().min(1), 0), [{ min: 1 }]);
    assert.deepStrictEqual(await paramsOf(z.number().max(5), 6), [{ max: 5 }]);
    assert.deepStrictEqual(await paramsOf(z.array(z.number()).min(2), [1]), [
      { min: 2 },
    ]);
  });

  it('names exclusive bounds more/less (.gt, .positive, .lt)', async () => {
    assert.deepStrictEqual(await paramsOf(z.number().gt(0), 0), [{ more: 0 }]);
    assert.deepStrictEqual(await paramsOf(z.number().positive(), 0), [
      { more: 0 },
    ]);
    assert.deepStrictEqual(await paramsOf(z.number().lt(10), 10), [
      { less: 10 },
    ]);
    assert.deepStrictEqual(await paramsOf(z.number().negative(), 0), [
      { less: 0 },
    ]);
  });

  it('treats a bound without `inclusive` as exclusive, as zod renders it', async () => {
    const schema = z.string().superRefine((_value, ctx) => {
      ctx.addIssue({ code: 'too_small', origin: 'string', minimum: 3 });
      ctx.addIssue({ code: 'too_big', origin: 'string', maximum: 1 });
    });
    assert.deepStrictEqual(await paramsOf(schema, 'ab'), [
      { more: 3 },
      { less: 1 },
    ]);
  });

  it('passes date bounds as dates, as yup does', async () => {
    const bound = new Date('2020-01-01');
    const before = new Date('2019-01-01');
    const after = new Date('2021-01-01');
    assert.deepStrictEqual(await paramsOf(z.date().min(bound), before), [
      { min: bound },
    ]);
    assert.deepStrictEqual(await paramsOf(z.date().max(bound), after), [
      { max: bound },
    ]);

    const exclusive = z.date().superRefine((_value, ctx) => {
      ctx.addIssue({ code: 'too_small', origin: 'date', minimum: +bound });
      ctx.addIssue({ code: 'too_big', origin: 'date', maximum: +bound });
    });
    assert.deepStrictEqual(await paramsOf(exclusive, bound), [
      { more: bound },
      { less: bound },
    ]);
  });

  it('names an exact .length() on a string or an array `length`', async () => {
    const str = z.string().length(4);
    assert.deepStrictEqual(await paramsOf(str, 'ab'), [{ length: 4 }]);
    assert.deepStrictEqual(await paramsOf(str, 'abcdef'), [{ length: 4 }]);

    const arr = z.array(z.number()).length(2);
    assert.deepStrictEqual(await paramsOf(arr, [1]), [{ length: 2 }]);
    assert.deepStrictEqual(await paramsOf(arr, [1, 2, 3]), [{ length: 2 }]);
  });

  it('joins enum and literal options into `values` exactly like yup oneOf', async () => {
    assert.deepStrictEqual(await paramsOf(z.enum(['a', 'b', 'c']), 'd'), [
      { values: 'a, b, c' },
    ]);
    assert.deepStrictEqual(await paramsOf(z.literal('x'), 'y'), [
      { values: 'x' },
    ]);

    const yupValues = await mixed()
      .oneOf(['a', 1, true])
      .validate('nope')
      .catch((err: { params?: { values?: unknown } }) => err.params?.values);
    assert.strictEqual(yupValues, 'a, 1, true');
    assert.deepStrictEqual(await paramsOf(z.literal(['a', 1, true]), 'nope'), [
      { values: yupValues },
    ]);
  });

  it('keeps the params of a custom refinement', async () => {
    const refined = z.string().refine((value) => value.length > 3, {
      message: 'upload.tooBig',
      params: { index: 2, maxSize: 10 },
    });
    assert.deepStrictEqual(await paramsOf(refined, 'ab'), [
      { index: 2, maxSize: 10 },
    ]);

    const superRefined = z.string().superRefine((_value, ctx) => {
      ctx.addIssue({ code: 'custom', message: 'x.y', params: { maxSize: 5 } });
    });
    assert.deepStrictEqual(await paramsOf(superRefined, 'ab'), [
      { maxSize: 5 },
    ]);
  });

  it('drops custom params that are not an object', async () => {
    const schema = failingSchema('zod', [
      { code: 'custom', params: 'oops', path: ['a'], message: 'x.y' },
      { code: 'custom', params: ['oops'], path: ['b'], message: 'x.y' },
    ]);
    const issues = await issuesOf(schema, {});
    assert.deepStrictEqual(issues, [
      { code: 'custom', path: ['a'], message: 'x.y' },
      { code: 'custom', path: ['b'], message: 'x.y' },
    ]);
  });

  it('adds no params to other issue codes', async () => {
    const schema = z.object({ name: z.string(), email: z.email() });
    const issues = await issuesOf(schema, { name: 1, email: 'x' });
    assert.strictEqual(issues.length, 2);
    for (const issue of issues) {
      assert.ok(!('params' in issue));
    }
    // A refinement without params gets none either.
    const refined = z.string().refine((value) => value.length > 3, 'x.y');
    assert.deepStrictEqual(await paramsOf(refined, 'ab'), [undefined]);
  });

  it('keeps every other field of the issue unchanged', async () => {
    const issues = await issuesOf(z.object({ name: z.string().min(2) }), {
      name: 'a',
    });
    assert.deepStrictEqual(issues, [
      {
        origin: 'string',
        code: 'too_small',
        minimum: 2,
        inclusive: true,
        path: ['name'],
        message: 'Too small: expected string to have >=2 characters',
        params: { min: 2 },
      },
    ]);
  });

  it('never copies the submitted input into params', async () => {
    const schema = failingSchema('zod', [
      {
        code: 'too_small',
        minimum: 8,
        inclusive: true,
        input: 'hunter2',
        path: ['password'],
        message: 'validation.stringMin',
      },
      {
        code: 'invalid_value',
        values: ['a', 'b'],
        input: 'hunter2',
        path: ['kind'],
        message: 'validation.oneOf',
      },
    ]);
    const params = await paramsOf(schema, {});
    assert.deepStrictEqual(params, [{ min: 8 }, { values: 'a, b' }]);
    assert.doesNotMatch(JSON.stringify(params), /hunter2/);
  });

  it('leaves the issues of a non-zod validator unchanged', async () => {
    const issues = [
      {
        kind: 'validation',
        type: 'min_length',
        requirement: 2,
        path: ['name'],
        message: 'Invalid length',
      },
      { code: 'too_small', minimum: 2, inclusive: true, message: 'm' },
    ];
    assert.deepStrictEqual(
      await issuesOf(failingSchema('valibot', issues), {}),
      issues,
    );
  });

  it('lets locale strings interpolate zod bounds', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: 'en',
      resources: {
        en: {
          translation: {
            validation: {
              stringMin: 'Min characters: {{min}}',
              numberMore: 'Must be greater than {{more}}',
            },
          },
        },
      },
    });
    const schema = z.object({
      name: z.string().min(2, 'validation.stringMin'),
      age: z.number().positive('validation.numberMore'),
    });

    const issues = await issuesOf(schema, { name: 'a', age: 0 });

    assert.deepStrictEqual(
      translateIssues(issues, i18n.t).map((issue) => issue.message),
      ['Min characters: 2', 'Must be greater than 0'],
    );
  });
});
