import { randomUUID } from 'node:crypto';
import type { MongoError } from 'mongodb';
import type { Schema } from 'mongoose';
import type {
  ExtractProperty,
  GetModelTypeFromClass,
  GetModelTypeLiteFromSchema,
} from '../modules/BaseModel.ts';
import { BaseModel } from '../modules/BaseModel.ts';

export type TLock = GetModelTypeFromClass<typeof Lock>;

class Lock extends BaseModel {
  static initHooks(schema: Schema) {
    schema.index({ expiredAt: 1 }, { expireAfterSeconds: 0 });
  }

  static get modelSchema() {
    return {
      _id: { type: String, required: true },
      expiredAt: {
        type: Date,
      },
      owner: { type: String },
    } as const;
  }

  static get modelStatics() {
    type LockModelLite = GetModelTypeLiteFromSchema<
      typeof Lock.modelSchema,
      ExtractProperty<typeof Lock, 'schemaOptions'>
    >;

    const acquire = async (
      model: LockModelLite,
      name: string,
      ttlSeconds: number,
      owner?: string,
    ) => {
      try {
        // A live record misses the filter, so the upsert hits its unique _id.
        // Missing/null expiry is reclaimable, like an expired record.
        await model.findOneAndUpdate(
          {
            _id: name,
            $or: [{ expiredAt: { $lte: new Date() } }, { expiredAt: null }],
          },
          {
            expiredAt: new Date(Date.now() + ttlSeconds * 1000),
            owner: owner ?? null,
          },
          { upsert: true },
        );
        return true;
      } catch (error: unknown) {
        if ((error as MongoError).code !== 11000) {
          throw error;
        }
        return false;
      }
    };

    return {
      /** Acquire an anonymous lock by name. Use acquireLease for ownership checks. */
      acquireLock: function (
        this: LockModelLite,
        name: string,
        ttlSeconds = 30,
      ) {
        return acquire(this, name, ttlSeconds);
      },

      /** Only anonymous locks can be released by name. */
      releaseLock: async function (this: LockModelLite, name: string) {
        const res = await this.deleteOne({ _id: name, owner: null });
        return res.acknowledged && res.deletedCount === 1;
      },

      /**
       * Acquire a renewable lease, or return false while the name is busy.
       * Only this acquisition can renew or release its unexpired lease.
       */
      acquireLease: async function (
        this: LockModelLite,
        name: string,
        ttlSeconds = 30,
      ) {
        const owner = randomUUID();
        if (!(await acquire(this, name, ttlSeconds, owner))) {
          return false as const;
        }
        // Check expiry at the database, including writes delayed in transit.
        const live = {
          _id: name,
          owner,
          $expr: { $gt: ['$expiredAt', '$$NOW'] },
        };
        return {
          renew: async () => {
            const expiredAt = new Date(Date.now() + ttlSeconds * 1000);
            const res = await this.updateOne(live, { $set: { expiredAt } });
            // A delayed acknowledgement may arrive after the new deadline.
            return res.matchedCount === 1 && Date.now() < expiredAt.getTime();
          },
          release: async () => {
            const res = await this.deleteOne(live);
            return res.deletedCount === 1;
          },
        };
      },

      /**
       * Resolve once the named lock is gone or expires. Optionally reject after
       * `timeoutMs` so callers can bound the wait.
       * @param {string} name
       * @param {number} [timeoutMs] reject after this many ms if still locked
       */
      waitForUnlock: async function (
        this: LockModelLite,
        name: string,
        timeoutMs?: number,
      ) {
        // The driver opens the change-stream cursor lazily on the first
        // 'change' listener and only then fixes its server-side start point.
        // Checking existence BEFORE that point leaves a window where a delete
        // is missed forever. So: attach the listener (opening the cursor),
        // wait for 'resumeTokenChanged' — the wrapper's first signal that the
        // aggregate has run and the start point is fixed — and only then read.
        // A delete after that point is guaranteed observed. The re-check also
        // treats an expired record as unlocked, then schedules another check
        // at a live lock's expiry so callers don't wait for Mongo's TTL reaper.
        const stream = this.watch([
          { $match: { operationType: 'delete', 'documentKey._id': name } },
        ]);
        try {
          return await new Promise<boolean | undefined>((resolve, reject) => {
            let settled = false;
            let expiryTimer: ReturnType<typeof setTimeout> | undefined;
            let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
            const clearTimers = () => {
              if (expiryTimer) {
                clearTimeout(expiryTimer);
              }
              if (timeoutTimer) {
                clearTimeout(timeoutTimer);
              }
            };
            const finish = (value: boolean | undefined) => {
              if (settled) {
                return;
              }
              settled = true;
              clearTimers();
              resolve(value);
            };
            const fail = (error: unknown) => {
              if (settled) {
                return;
              }
              settled = true;
              clearTimers();
              reject(error);
            };
            const checkActiveLock = async () => {
              if (settled) {
                return;
              }
              try {
                const activeLock = await this.findOne({
                  _id: name,
                  expiredAt: { $gt: new Date() },
                });
                if (settled) {
                  return;
                }
                if (!activeLock?.expiredAt) {
                  finish(undefined);
                  return;
                }
                const expiresAt = activeLock.expiredAt.getTime();
                if (expiresAt <= Date.now()) {
                  finish(undefined);
                  return;
                }
                expiryTimer = setTimeout(
                  () => void checkActiveLock(),
                  Math.min(
                    2_147_483_647,
                    Math.max(1, expiresAt - Date.now() + 1),
                  ),
                );
                expiryTimer.unref();
              } catch (error) {
                fail(error);
              }
            };

            stream.on('change', () => finish(true));
            // A standalone Mongo (change streams need a replica set) or a stream
            // failure emits 'error'; unhandled, it would crash the process.
            stream.on('error', fail);
            stream.once('resumeTokenChanged', () => void checkActiveLock());
            if (timeoutMs) {
              timeoutTimer = setTimeout(
                () => fail(new Error(`waitForUnlock('${name}') timed out`)),
                timeoutMs,
              );
              timeoutTimer.unref();
            }
          });
        } finally {
          await stream.close().catch(() => {});
        }
      },

      /**
       * get lock remaining time based on lock name
       * @param {string} name
       */
      getLockData: async function (this: LockModelLite, name: string) {
        const res = await this.findOne({ _id: name });
        if (!res?.expiredAt) {
          return { ttl: 0 };
        }
        return { ttl: res.expiredAt.getTime() - Date.now() };
      },

      /**
       * get lock remaining time based on lock name
       * @param {string[]} names
       */
      getLocksData: async function (this: LockModelLite, names: string[]) {
        const res = await this.find({ _id: { $in: names } });
        const lockMap = new Map(res.map((lock) => [lock._id, lock]));

        return names.map((name) => {
          const lock = lockMap.get(name);
          return {
            name,
            ttl: lock?.expiredAt ? lock.expiredAt.getTime() - Date.now() : 0,
          };
        });
      },
    } as const;
  }
}

export default Lock;
