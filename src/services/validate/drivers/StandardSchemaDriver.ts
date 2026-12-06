import type {
  JsonSchema,
  StandardSchemaV1,
  ValidationIssue,
  ValidatorDriver,
} from '../types.ts';
import { ValidationError } from '../ValidationError.ts';

/**
 * Generic Standard Schema driver. Handles any validator that implements
 * the `~standard` interface (zod ≥3.24, valibot, arktype, custom user
 * Standard-Schema-conformant shapes — and yup, when no more-specific
 * driver is registered).
 *
 * Most popular libs strip unknown fields by default in their Standard
 * Schema validate (zod, valibot, arktype). Yup is the outlier — see
 * `YupDriver.ts` for the strip-preserving fast path.
 *
 * `toJsonSchema` is vendor-generic: Standard Schema itself carries no shape, so
 * conversion delegates to each lib's native exporter — a `.toJsonSchema()`
 * method on the schema (arktype, …), else zod's `z.toJSONSchema` (lazy-imported
 * so zod stays an optional peer). Vendors with no introspection return null and
 * the caller (OpenAPI generator) degrades to a placeholder.
 */
export const standardSchemaDriver: ValidatorDriver = {
  canHandle(body: unknown): boolean {
    return (
      typeof body === 'object' &&
      body !== null &&
      '~standard' in body &&
      typeof (body as Partial<StandardSchemaV1>)['~standard'] === 'object'
    );
  },

  async validate(body: unknown, data: unknown): Promise<unknown> {
    const std = (body as StandardSchemaV1)['~standard'];
    const result = await std.validate(data);
    // Per the Standard Schema spec, success is signalled by absent `issues`; a
    // non-conformant validator returning an empty `issues: []` is not a failure,
    // so don't reject a valid `value` with an empty ValidationError. (An empty
    // `issues` array keeps `result` typed as a failure, hence the `value` read.)
    if (result.issues && result.issues.length > 0) {
      throw new ValidationError(
        std.vendor === 'zod' ? result.issues.map(withZodParams) : result.issues,
      );
    }
    return (result as { value?: unknown }).value;
  },

  async toJsonSchema(body: unknown): Promise<JsonSchema | null> {
    // 1. A native instance method (arktype's `.toJsonSchema()`, and any future
    //    lib that exposes one). Covers the general case without a per-vendor branch.
    const native = (body as { toJsonSchema?: unknown }).toJsonSchema;
    if (typeof native === 'function') {
      return (native as () => JsonSchema).call(body);
    }

    // 2. zod (≥4) — converter lives on the `zod` module, not the schema. Lazy
    //    import keeps zod an optional peer; only reached when a zod schema is used.
    const vendor = (body as StandardSchemaV1)['~standard']?.vendor;
    if (vendor === 'zod') {
      const mod = (await import('zod')) as unknown as {
        toJSONSchema?: ZodToJsonSchema;
        z?: { toJSONSchema?: ZodToJsonSchema };
      };
      const toJSONSchema = mod.toJSONSchema ?? mod.z?.toJSONSchema;
      if (typeof toJSONSchema === 'function') {
        // Route schemas describe what an HTTP client sends, so transforms and
        // coercions must be rendered from their INPUT shape. A validator detail
        // that JSON Schema cannot express degrades to `{}` instead of aborting
        // the entire OpenAPI export. `z.coerce.date()` accepts wire values but
        // otherwise becomes `{}`; the framework's HTTP convention documents it
        // as an RFC 3339 date-time string.
        return toJSONSchema(body, {
          target: 'draft-2020-12',
          io: 'input',
          unrepresentable: 'any',
          override: applyZodOpenApiOverride,
        });
      }
    }

    // 3. valibot / older zod / anything else with no introspection → degrade.
    return null;
  },
};

interface ZodIssue extends StandardSchemaV1.Issue {
  readonly code?: string;
  readonly origin?: string;
  readonly minimum?: unknown;
  readonly maximum?: unknown;
  readonly inclusive?: boolean;
  readonly exact?: boolean;
  readonly values?: unknown;
  readonly params?: unknown;
}

/**
 * Gives zod issues the same `params` names yup uses (`min`, `max`, `length`,
 * `more`, `less`, `values`), so one set of locale strings serves both.
 * Custom refinements keep their own `params`.
 */
function withZodParams(issue: ZodIssue): ValidationIssue {
  const { params: _, ...rest } = issue;
  const params = zodIssueParams(issue);
  return params ? { ...rest, params } : rest;
}

/** zod 4 reports a date bound in epoch milliseconds; yup passes the `Date`. */
function zodBound(issue: ZodIssue, bound: unknown): unknown {
  return issue.origin === 'date' && typeof bound === 'number'
    ? new Date(bound)
    : bound;
}

function zodIssueParams(issue: ZodIssue): Record<string, unknown> | undefined {
  switch (issue.code) {
    // zod renders a missing `inclusive` as exclusive (`>` / `<`).
    case 'too_small': {
      if (issue.exact) {
        return { length: issue.minimum };
      }
      const min = zodBound(issue, issue.minimum);
      return issue.inclusive ? { min } : { more: min };
    }
    case 'too_big': {
      if (issue.exact) {
        return { length: issue.maximum };
      }
      const max = zodBound(issue, issue.maximum);
      return issue.inclusive ? { max } : { less: max };
    }
    case 'invalid_value':
      // Joined exactly like yup's `oneOf` message param.
      return Array.isArray(issue.values)
        ? { values: issue.values.join(', ') }
        : undefined;
    case 'custom':
      return typeof issue.params === 'object' &&
        issue.params !== null &&
        !Array.isArray(issue.params)
        ? (issue.params as Record<string, unknown>)
        : undefined;
    default:
      return undefined;
  }
}

type ZodToJsonSchema = (
  schema: unknown,
  opts?: {
    target?: string;
    io?: 'input' | 'output';
    unrepresentable?: 'throw' | 'any';
    override?: (ctx: ZodOverrideContext) => void;
  },
) => JsonSchema;

interface ZodOverrideContext {
  zodSchema?: {
    _zod?: {
      def?: { type?: unknown; coerce?: unknown };
    };
  };
  jsonSchema: JsonSchema;
  path: Array<string | number>;
}

function applyZodOpenApiOverride(ctx: ZodOverrideContext): void {
  const def = ctx.zodSchema?._zod?.def;
  if (def?.type === 'date' && def.coerce === true) {
    ctx.jsonSchema.type = 'string';
    ctx.jsonSchema.format = 'date-time';
  }
}
