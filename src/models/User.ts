import { createHash, randomBytes } from 'node:crypto';
import type { HydratedDocument, Model, Schema } from 'mongoose';
import mongoose from 'mongoose';
import { appInstance } from '../helpers/appInstance.ts';
import {
  burnPasswordVerify,
  hashPassword,
  verifyPassword,
} from '../helpers/crypto.ts';
import type {
  ExtractProperty,
  GetModelTypeFromClass,
  GetModelTypeLiteFromSchema,
} from '../modules/BaseModel.ts';
import { BaseModel } from '../modules/BaseModel.ts';
import { BadRequestError } from '../services/http/httpErrors.ts';
import type { TI18n } from '../services/i18n/types.ts';

/** A fresh, unguessable bearer token (43-char base64url, 256 bits). */
const createRandomToken = () => randomBytes(32).toString('base64url');

/**
 * Hash a token for storage/lookup. Tokens are high-entropy random values, so a
 * fast hash (SHA-256) is correct here — brute-force is infeasible and a slow
 * KDF would only add latency. Stored hashed so a DB read leak can't be replayed
 * as live bearer tokens. Exported so callers that match tokens directly (e.g.
 * logout's `$pull`) hash the same way.
 *
 * NOTE: `token` is ALWAYS a `createRandomToken()` output (256-bit `randomBytes`),
 * never a user-chosen password — including the `passwordRecoveryToken` /
 * `verificationToken` / `sessionToken` values that flow in. CodeQL's
 * `js/insufficient-password-hash` assumes low-entropy, human-chosen input and so
 * does not apply: a slow password KDF (bcrypt/scrypt/Argon2) would protect
 * nothing across a 2^256 search space. Real user passwords are hashed separately
 * with `hashPassword` (a proper KDF) in the `save` pre-hook below.
 */
export const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('base64url');

export type UserModelLite = GetModelTypeLiteFromSchema<
  typeof User.modelSchema,
  ExtractProperty<typeof User, 'schemaOptions'>
>;

export type TUser = GetModelTypeFromClass<typeof User>;

type UserSchemaDocument = InstanceType<UserModelLite>;
type RawDocumentOf<T> =
  T extends Model<
    infer Raw,
    infer _QueryHelpers,
    infer _InstanceMethods,
    infer _Virtuals,
    infer _HydratedDocument,
    infer _Schema,
    infer _Document
  >
    ? Raw
    : never;
type UserSchemaRawDocument = RawDocumentOf<UserModelLite>;

export type UserAuthField =
  | 'email'
  | 'password'
  | 'sessionTokens'
  | 'verificationTokens'
  | 'passwordRecoveryTokens';

/**
 * Schema-derived fields used by the framework's auth statics and instance
 * methods. `TField` lets each operation expose only the paths it actually
 * needs; omitting it selects the complete auth field set. The `Pick` is a
 * structural behavior capability, not a separately maintained model shape, so
 * `User.modelSchema` remains the single source of truth.
 */
export type UserAuthDoc<TField extends UserAuthField = UserAuthField> = Pick<
  UserSchemaRawDocument,
  TField
>;

/** Schema-derived hydrated fields the instance-side auth helpers bind to. */
export type UserAuthInstance = Pick<UserSchemaDocument, UserAuthField> & {
  save: () => Promise<unknown>;
};

/**
 * Any Mongoose `User` model an auth static can bind to: one whose documents
 * carry its selected {@link UserAuthDoc} fields. The framework's own `User` and
 * a replacement that supports that operation both satisfy it.
 *
 * `TSchema` is deliberately `unknown`. Since Mongoose 9.8.1, leaving that
 * generic as its `any` default reconstructs a fully typed `Model.schema`; that
 * makes otherwise-compatible models invariant in their complete raw schema.
 * These auth helpers never touch `schema`, so hiding only that unused surface
 * preserves the useful Model operations and the caller's concrete
 * `InstanceType<T>` without requiring every customized User to have exactly the
 * framework schema.
 */
export type UserAuthModel<TField extends UserAuthField = UserAuthField> = Model<
  UserAuthDoc<TField>,
  object,
  object,
  object,
  HydratedDocument<UserAuthDoc<TField>>,
  unknown
>;

/**
 * The fields `getPublic` reads, as a plain object (a `Pick` of the framework
 * document — NOT the Mongoose `Document` type, whose invariance would reject an
 * additive project model). Binding `this` to this keeps `getPublic`'s return
 * types PRECISE for every caller while still letting a project model that keeps
 * these fields reuse it. A model that reshapes them (e.g. an i18n `name`)
 * doesn't match and overrides `getPublic` with its own public shape.
 */
export type UserPublicDoc = Pick<
  InstanceType<UserModelLite>,
  'avatar' | 'name' | 'email' | 'id' | 'isVerified' | 'permissions' | 'locale'
>;

type ArrayPath<T extends object> = {
  [K in keyof T]-?: NonNullable<T[K]> extends readonly unknown[] ? K : never;
}[keyof T];

/**
 * Clear through Mongoose's runtime property setter while keeping the public
 * hydrated property typed as its real `DocumentArray`. This preserves the
 * direct-assignment versioning behavior these auth helpers historically used.
 */
const clearHydratedArray = <T extends object>(
  document: T,
  path: ArrayPath<T>,
) => Object.assign(document, { [path]: [] });

// A token helper may be saving a pending credential change. Only the hash
// it just generated may survive that same save's revocation.
const issuing = new WeakMap<object, string>();
async function saveWithNewToken(
  user: UserAuthInstance &
    Partial<Pick<UserSchemaDocument, '$where' | 'isModified' | 'isSelected'>>,
  hash: string,
) {
  // Session and email tokens must still belong to the credentials we read.
  // Changing a credential in this very save is safe: the hook revokes the old set.
  const previousWhere = user.$where;
  if (user.isModified) {
    for (const field of ['password', 'email'] as const) {
      if (
        !user.isModified(field) &&
        (user.isSelected?.(field) ?? user[field] !== undefined)
      ) {
        user.$where = { ...user.$where, [field]: user[field] ?? null };
      }
    }
  }
  issuing.set(user, hash);
  try {
    await user.save();
  } finally {
    issuing.delete(user);
    if (user.isModified) {
      user.$where = previousWhere;
    }
  }
}

/**
 * Augmentation point so `req.appInfo.user` follows a project's OWN `User` model
 * when it replaces the framework's. `node src/cli.ts generatetypes` emits this
 * automatically into `genTypes.d.ts` (mirroring how it types
 * `app.getModel('User')`); declare it by hand only if you don't run codegen.
 * `User` must be the hydrated DOCUMENT type, so wrap the model class in
 * `InstanceType<GetModelTypeFromClass<…>>`:
 *
 *   import type { GetModelTypeFromClass } from '@adaptivestone/framework/modules/BaseModel.js';
 *   declare module '@adaptivestone/framework/models/User.js' {
 *     interface AppModels {
 *       User: InstanceType<GetModelTypeFromClass<typeof MyUser>>;
 *     }
 *   }
 */
// biome-ignore lint/suspicious/noEmptyInterface: augmentation target — empty by design
export interface AppModels {}

/**
 * The `User` instance type middlewares contribute to `req.appInfo.user`: the
 * project's own model when known (via `AppModels`), otherwise the framework's.
 * Keeps `appInfo.user` in sync with `app.getModel('User')`.
 */
export type AppUser = AppModels extends { User: infer U }
  ? U
  : InstanceType<TUser>;

/**
 * The framework's default `User` model — and the intended customization point.
 * Two supported ways to replace it with a project model (drop yours in the
 * app's `models/` folder under the name `User`; codegen rebinds `getModel`,
 * `req.appInfo.user`, and `AppModels` to it):
 *
 * 1. **Add fields** — `extends User`, spread the schema, append your own:
 *    ```ts
 *    class User extends FrameworkUser {
 *      static get modelSchema() {
 *        return { ...FrameworkUser.modelSchema, company: { type: String } } as const;
 *      }
 *    }
 *    ```
 *    The inherited auth statics & instance methods keep working as-is.
 *
 * 2. **Reshape fields** (e.g. an i18n `name`, a singular `role`) — TypeScript
 *    can't express a field-type *replacement* through `extends` (the static-side
 *    getter override is checked covariantly → TS2417), so **compose**: extend
 *    {@link BaseModel} and reuse the auth logic by spreading it in.
 *    ```ts
 *    class User extends BaseModel {
 *      static get modelSchema() { return { ...your reshaped schema } as const; }
 *      static get modelStatics() { return { ...FrameworkUser.modelStatics } as const; }
 *      static get modelInstanceMethods() { return { ...FrameworkUser.modelInstanceMethods } as const; }
 *      static initHooks(schema: Schema) { FrameworkUser.initHooks(schema); }
 *    }
 *    ```
 *    The spread statics/methods are typed structurally ({@link UserAuthDoc} /
 *    {@link UserAuthModel}), so they stay callable on your model without casts.
 */
class User extends BaseModel {
  static initHooks(schema: Schema) {
    // Only affect JSON output. Preserve the document, toObject(), and an
    // application's explicit serialization policy on a replacement schema.
    const json = schema.get('toJSON');
    if (json?.transform === undefined) {
      schema.set('toJSON', {
        ...json,
        transform(_doc, value) {
          const {
            password,
            sessionTokens,
            verificationTokens,
            passwordRecoveryTokens,
            ...fields
          } = value;
          return fields;
        },
      });
    }
    schema.pre(
      'save',
      async function userPreSaveHook(this: InstanceType<UserModelLite>) {
        const emailChanged = this.isModified('email');
        const passwordChanged = this.isModified('password');
        if (!this.isNew && (emailChanged || passwordChanged)) {
          if (emailChanged) {
            this.isVerified = false;
          }
          // Force a versioned replacement even for arrays that were empty
          // when read. A concurrent link or session must not survive a reset.
          const fresh = issuing.get(this);
          for (const path of [
            'sessionTokens',
            'verificationTokens',
            'passwordRecoveryTokens',
          ] as const) {
            this.set(
              path,
              fresh ? (this[path]?.filter((t) => t.token === fresh) ?? []) : [],
            );
            this.markModified(path);
          }
        }
        if (
          passwordChanged &&
          typeof this.password === 'string' &&
          this.password.length > 0
        ) {
          this.password = await hashPassword(this.password as string);
        }
      },
    );
    schema.index({ 'sessionTokens.token': 1 });
    schema.index({ 'verificationTokens.token': 1 });
    schema.index({ 'passwordRecoveryTokens.token': 1 });
  }

  static get modelSchema() {
    return {
      avatar: {
        type: String,
        maxlength: 255,
      },
      name: {
        first: {
          type: String,
          maxlength: 255,
        },
        last: {
          type: String,
          maxlength: 255,
        },
        nick: {
          minlength: 3,
          maxlength: 255,
          type: String,
          index: {
            unique: true,
            partialFilterExpression: { 'name.nick': { $type: 'string' } },
          },
        },
      },
      password: String,
      email: {
        type: String,
        maxlength: 255,
        index: {
          unique: true,
          partialFilterExpression: { email: { $type: 'string' } },
        },
      },
      sessionTokens: [{ token: String, valid: Date }],
      verificationTokens: [{ until: Date, token: String }],
      passwordRecoveryTokens: [{ until: Date, token: String }],
      permissions: [String],
      roles: [String],
      isVerified: { type: Boolean, default: false },
      locale: { type: String, default: 'en' },
      languages: [String],
    } as const;
  }

  static get modelStatics() {
    return {
      /**
       * Get user by email and password
       * @param {string} email
       * @param {string} password
       * @returns {Promise<InstanceType<UserModelLite> | false>}
       */
      getUserByEmailAndPassword: async function getUserByEmailAndPassword<
        T extends UserAuthModel<'email' | 'password'>,
      >(this: T, email: string, password: string) {
        const data = await this.findOne<InstanceType<T>>({
          email: String(email),
        });
        if (!data?.password) {
          // Equalize timing with the real verify path: a missing account (or one
          // without a password) must not be distinguishable by response latency.
          await burnPasswordVerify(password);
          return false;
        }
        const { valid, needsRehash } = await verifyPassword(
          password,
          data.password as string,
        );
        if (!valid) {
          return false;
        }
        // Login is the only time we hold the plaintext, so it is the only place
        // a legacy/under-target hash can be upgraded. Never fail the login if
        // the upgrade write fails — the user already authenticated correctly.
        if (needsRehash) {
          try {
            const newHash = await hashPassword(password);
            // Direct update bypasses the pre-save hook, which would otherwise
            // re-hash the already-hashed string and lock the user out.
            const upgrade = await this.updateOne(
              { _id: data._id, password: data.password },
              { password: newHash },
            );
            // A password reset/change won the race. Never overwrite it or
            // issue a session using the credentials read before that change.
            if (upgrade.matchedCount === 0) {
              return false;
            }
            // Keep the in-memory hash equal to the stored one without marking
            // it modified (a save would hash it again): `generateToken` binds
            // the new session to this value.
            data.set('password', newHash);
            data.unmarkModified('password');
          } catch (e) {
            appInstance.logger?.error('Failed to upgrade password hash', e);
          }
        }
        return data;
      },
      /**
       * Get user by token
       * @param {string}
       * @returns {Promise<InstanceType<UserModelLite> | false>}
       */
      getUserByToken: async function getUserByToken<
        T extends UserAuthModel<'sessionTokens'>,
      >(this: T, token: string) {
        const data = await this.findOne<InstanceType<T>>({
          sessionTokens: {
            $elemMatch: {
              token: hashToken(String(token)),
              valid: { $gt: new Date() },
            },
          },
        });
        return data || false;
      },
      /**
       * Get user by email
       * @param {string}
       * @returns {Promise<InstanceType<UserModelLite> | false>}
       */
      getUserByEmail: async function getUserByEmail<
        T extends UserAuthModel<'email'>,
      >(this: T, email: string) {
        const data = await this.findOne<InstanceType<T>>({
          email: String(email),
        });
        if (!data) {
          return false;
        }
        return data;
      },
      /**
       * Get user by password recovery token and consume the token. Pass
       * `{ save: false }` to skip the write: the token is removed only from the
       * returned document, and your own `save()` persists it with your changes.
       * @param {string} passwordRecoveryToken
       * @param {{ save?: boolean }} [options]
       * @returns {Promise<InstanceType<UserModelLite>>}
       * @throws {Error} `User not exists` when no live token matches.
       */
      getUserByPasswordRecoveryToken:
        async function getUserByPasswordRecoveryToken<
          T extends UserAuthModel<'passwordRecoveryTokens'>,
        >(
          this: T,
          passwordRecoveryToken: string,
          options: { save?: boolean } = {},
        ) {
          const hashed = hashToken(String(passwordRecoveryToken));
          const data = await this.findOne<InstanceType<T>>({
            passwordRecoveryTokens: {
              $elemMatch: {
                token: hashed,
                until: { $gt: new Date() },
              },
            },
          });
          if (!data) {
            return Promise.reject(new Error('User not exists'));
          }

          // Consume the matched token specifically — not just the last array
          // element — so a model that ever holds multiple tokens can't leave the
          // just-used one live.
          data.passwordRecoveryTokens = data.passwordRecoveryTokens?.filter(
            (t) => t.token !== hashed,
          ) as typeof data.passwordRecoveryTokens;

          if (options.save === false) {
            return data;
          }
          const result = await data.save();
          return result;
        },
      /**
       * Get user by verification token and consume the token. Pass
       * `{ save: false }` to skip the write: the token is removed only from the
       * returned document, and your own `save()` persists it with your changes.
       * @param {string} verificationToken
       * @param {{ save?: boolean }} [options]
       * @returns {Promise<InstanceType<UserModelLite>>}
       * @throws {Error} `User not exists` when no live token matches.
       */
      getUserByVerificationToken: async function getUserByVerificationToken<
        T extends UserAuthModel<'verificationTokens'>,
      >(this: T, verificationToken: string, options: { save?: boolean } = {}) {
        const hashed = hashToken(String(verificationToken));
        const data = await this.findOne<InstanceType<T>>({
          verificationTokens: {
            $elemMatch: {
              token: hashed,
              until: { $gt: new Date() },
            },
          },
        });
        if (!data) {
          return Promise.reject(new Error('User not exists'));
        }

        // Consume the matched token specifically — not just the last array
        // element — so a model that ever holds multiple tokens can't leave the
        // just-used one live.
        data.verificationTokens = data.verificationTokens?.filter(
          (t) => t.token !== hashed,
        ) as typeof data.verificationTokens;

        if (options.save === false) {
          return data;
        }
        const result = await data.save();
        return result;
      },
    } as const;
  }

  static get modelInstanceMethods() {
    return {
      /**
       * Generate a session token for the user and save the document. Rejects
       * with a 400 `BadRequestError`, the wrong-password answer, when the stored
       * password changed after this document was read.
       * @returns {Object}
       */
      generateToken: async function (
        this: UserAuthInstance &
          Pick<UserSchemaDocument, '_id' | '$where' | 'isModified'>,
      ) {
        const timestamp = new Date();
        timestamp.setDate(timestamp.getDate() + 30);
        const token = createRandomToken();
        if (!this.sessionTokens) {
          clearHydratedArray(this, 'sessionTokens');
        }
        const now = new Date();
        const hasExpired = this.sessionTokens.some(
          (t) => !(t.valid && new Date(t.valid) > now),
        );
        // Append only: an atomic `$push` cannot overwrite a concurrent login
        // or logout, while reassigning the array would rewrite it wholesale.
        const hash = hashToken(token);
        this.sessionTokens.push({ token: hash, valid: timestamp });
        try {
          await saveWithNewToken(this, hash);
        } catch (err) {
          // No match: the password changed meanwhile. Answer exactly like a
          // wrong password, so the race reveals nothing.
          if (
            err instanceof mongoose.Error.VersionError ||
            err instanceof mongoose.Error.DocumentNotFoundError
          ) {
            throw new BadRequestError({
              i18nKey: 'auth.errorUPValid',
              message: 'User/password not valid',
            });
          }
          throw err;
        }
        if (hasExpired) {
          // Prune separately: `$push` and `$pull` can't share one update.
          // Best effort — the session is already issued.
          const UserModel = this.constructor as unknown as {
            updateOne: (filter: object, update: object) => PromiseLike<unknown>;
          };
          try {
            await UserModel.updateOne(
              { _id: this._id },
              { $pull: { sessionTokens: { valid: { $not: { $gt: now } } } } },
            );
          } catch (e) {
            appInstance.logger?.error('Failed to prune expired sessions', e);
          }
        }
        // The raw token is returned to the caller exactly once; only its hash
        // is persisted. Wire format is unchanged.
        return { token, valid: timestamp };
      },
      /**
       * Send password recovery email
       * @param {Object}
       * @param {TI18n}
       * @param {string} i18n.language
       * @returns {Promise<boolean>}
       */
      sendPasswordRecoveryEmail: async function (
        this: UserAuthInstance & { name?: { nick?: string | null } | null },
        i18n: TI18n,
      ) {
        if (!this.email) {
          appInstance.logger?.error(
            'Cannot send password recovery email: user has no email address',
          );
          return false;
        }
        const passwordRecoveryToken =
          await userHelpers.generateUserPasswordRecoveryToken(this);
        // speed optimisation
        try {
          // @ts-expect-error module is optional
          const Mailer = (await import('@adaptivestone/framework-module-email'))
            .default;
          const mail = new Mailer(
            appInstance,
            'recovery',
            {
              link: `${i18n.language}/auth/recovery?password_recovery_token=${passwordRecoveryToken.token}`,
              editor: this.name?.nick,
            },
            i18n,
          );
          return mail.send(this.email);
        } catch {
          const error =
            'Mailer not found. Please install @adaptivestone/framework-module-email in order to use it';
          appInstance.logger?.error(error);
          return false;
        }
      },
      /**
       * Send verification email
       * @param {Object}
       * @param {TI18n} i18n
       * @param {string} i18n.language
       * @returns {Promise<boolean>}
       */
      sendVerificationEmail: async function (
        this: UserAuthInstance & { name?: { nick?: string | null } | null },
        i18n: TI18n,
      ) {
        if (!this.email) {
          appInstance.logger?.error(
            'Cannot send verification email: user has no email address',
          );
          return false;
        }
        const verificationToken =
          await userHelpers.generateUserVerificationToken(this);
        // speed optimisation
        try {
          // @ts-expect-error module is optional
          const Mailer = (await import('@adaptivestone/framework-module-email'))
            .default;
          const mail = new Mailer(
            appInstance,
            'verification',
            {
              link: `${i18n.language}/auth/login?verification_token=${verificationToken.token}`,
              editor: this.name?.nick,
            },
            i18n,
          );
          return mail.send(this.email);
        } catch {
          const error =
            'Mailer not found. Please install @adaptivestone/framework-module-email in order to use it';
          appInstance.logger?.error(error);
          return false;
        }
      } /**
       * Get public user data
       * @returns {Object}
       */,
      getPublic(this: UserPublicDoc) {
        return {
          avatar: this.avatar,
          name: this.name,
          email: this.email,
          id: this.id,
          isVerified: this.isVerified,
          permissions: this.permissions,
          locale: this.locale,
        };
      },
    } as const;
  }
}

export const userHelpers = {
  /**
   * Generate user verification token
   * @param {InstanceType<UserModelLite>} userMongoose
   * @returns {Promise<{ token: string; until: number }>}
   */
  generateUserVerificationToken: async function generateUserVerificationToken(
    userMongoose: UserAuthInstance,
  ) {
    const date = new Date();
    date.setDate(date.getDate() + 14);
    if (!userMongoose.email) {
      throw new Error('Email is required');
    }
    const token = createRandomToken();
    const hash = hashToken(token);
    clearHydratedArray(userMongoose, 'verificationTokens');
    userMongoose.verificationTokens.push({
      until: date,
      token: hash,
    });
    await saveWithNewToken(userMongoose, hash);
    // Raw token goes into the email link; only its hash is persisted.
    return { token, until: date.getTime() };
  },
  /**
   * Generate and persist a single-use password recovery link token.
   */
  generateUserPasswordRecoveryToken:
    async function generateUserPasswordRecoveryToken(
      userMongoose: UserAuthInstance,
    ) {
      if (!userMongoose.email) {
        throw new Error('Email is required');
      }
      const { passwordRecoveryTtlMinutes: minutes = 30 } =
        appInstance.getConfig('auth');
      if (
        typeof minutes !== 'number' ||
        !Number.isSafeInteger(minutes) ||
        minutes <= 0
      ) {
        throw new Error(
          'auth.passwordRecoveryTtlMinutes must be a positive integer',
        );
      }
      const date = new Date(Date.now() + minutes * 60_000);
      if (!Number.isFinite(date.getTime())) {
        throw new Error(
          'auth.passwordRecoveryTtlMinutes exceeds the supported date range',
        );
      }
      const token = createRandomToken();

      const hash = hashToken(token);
      clearHydratedArray(userMongoose, 'passwordRecoveryTokens');
      userMongoose.passwordRecoveryTokens.push({
        until: date,
        token: hash,
      });
      await saveWithNewToken(userMongoose, hash);
      // Raw token goes into the recovery email link; only its hash is persisted.
      return { token, until: date.getTime() };
    },
};

export default User;
