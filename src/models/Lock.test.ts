import assert from 'node:assert/strict';
import { before, describe, it, mock } from 'node:test';
import { appInstance } from '../helpers/appInstance.ts';
import { assertRejectsLike } from '../tests/assertions.ts';
import {
  mockImplementationOnce,
  mockRejectedValueOnce,
} from '../tests/mocks.ts';
import type { TLock } from './Lock.ts';

describe('Lock Model', () => {
  let Lock: TLock;
  const testLockName = 'test-lock';
  const testTtl = 30; // seconds

  before(async () => {
    Lock = appInstance.getModel('Lock') as unknown as TLock;
  });

  describe('acquireLock()', () => {
    it('should successfully acquire a new lock', async () => {
      const result = await Lock.acquireLock(testLockName, testTtl);
      assert.strictEqual(result, true);

      const lock = await Lock.findById(testLockName);
      assert.ok(lock);
    });

    it('should fail to acquire an existing lock', async () => {
      await Lock.acquireLock(testLockName, testTtl);
      const result = await Lock.acquireLock(testLockName);
      assert.strictEqual(result, false);
    });

    it('rethrows a non-duplicate-key error instead of swallowing it', async () => {
      // The old null-name validation trick no longer applies (findOneAndUpdate
      // upsert accepts it), so force a non-11000 failure directly: only E11000
      // (a live lock already exists) should be swallowed into `false`.
      const err = Object.assign(new Error('db exploded'), { code: 121 });
      const spy = mockRejectedValueOnce(
        mock.method(Lock, 'findOneAndUpdate'),
        err as never,
      );
      await assertRejectsLike(Lock.acquireLock('any-lock'), 'db exploded');
      spy.mock.restore();
    });
  });

  describe('releaseLock()', () => {
    it('should successfully release an existing lock', async () => {
      await Lock.acquireLock(testLockName);
      const result = await Lock.releaseLock(testLockName);
      assert.strictEqual(result, true);

      const lock = await Lock.findById(testLockName);
      assert.strictEqual(lock, null);
    });

    it('should return false when releasing non-existent lock', async () => {
      const result = await Lock.releaseLock('non-existent');
      assert.strictEqual(result, false);
    });
  });

  describe('acquireLease()', () => {
    it('protects, renews and releases the live acquisition', async () => {
      const name = 'owned-lease';
      const lease = await Lock.acquireLease(name, testTtl * 2);
      assert.ok(lease);
      assert.strictEqual(await Lock.acquireLease(name), false);
      assert.strictEqual(await Lock.acquireLock(name), false);
      assert.strictEqual(await Lock.releaseLock(name), false);

      const expiry = new Date(Date.now() + testTtl * 1000);
      await Lock.updateOne({ _id: name }, { expiredAt: expiry });
      assert.strictEqual(await lease.renew(), true);
      const renewed = await Lock.findById(name);
      assert.ok(renewed?.expiredAt && renewed.expiredAt > expiry);

      assert.strictEqual(await lease.release(), true);
      assert.strictEqual(await lease.renew(), false);
      assert.strictEqual(await lease.release(), false);
    });

    it('prevents expired or replaced owners from renewing or releasing a successor', async () => {
      const name = 'replaced-lease';
      const first = await Lock.acquireLease(name);
      assert.ok(first);
      const owner = (await Lock.findById(name))?.owner;
      assert.ok(owner);
      const expire = () =>
        Lock.updateOne({ _id: name }, { expiredAt: new Date(0) });

      await expire();
      assert.strictEqual(await first.renew(), false);
      assert.strictEqual(await first.release(), false);
      const second = await Lock.acquireLease(name);
      assert.ok(second);
      assert.notStrictEqual((await Lock.findById(name))?.owner, owner);
      assert.strictEqual(await first.renew(), false);
      assert.strictEqual(await first.release(), false);
      assert.strictEqual(await Lock.releaseLock(name), false);

      await expire();
      assert.strictEqual(await Lock.acquireLock(name), true);
      assert.strictEqual((await Lock.findById(name))?.owner, null);
      assert.strictEqual(await second.renew(), false);
      assert.strictEqual(await second.release(), false);
      assert.strictEqual(await Lock.releaseLock(name), true);
    });
  });

  describe('getLockData()', () => {
    it('should return ttl:0 for non-existent lock', async () => {
      const data = await Lock.getLockData('non-existent');
      assert.strictEqual(data.ttl, 0);
    });

    it('should return correct ttl for existing lock', async () => {
      const startTime = Date.now();
      await Lock.acquireLock(testLockName, testTtl);

      const data = await Lock.getLockData(testLockName);
      const expectedTtl = testTtl * 1000 - (Date.now() - startTime);

      // Allow 100ms tolerance for test execution time
      assert.ok(data.ttl > expectedTtl - 100);
      assert.ok(data.ttl <= testTtl * 1000);
    });
  });

  describe('getLocksData()', () => {
    it('should return ttl for multiple locks in input order', async () => {
      const names = ['lock1', 'lock2', 'lock3'];
      await Lock.acquireLock(names[0], 10);
      await Lock.acquireLock(names[2], 20);

      const results = await Lock.getLocksData(names);

      assert.strictEqual(results.length, 3);
      assert.deepStrictEqual(
        results.map((r) => r.name),
        names,
      );
      assert.ok(results[0].ttl > 0);
      assert.strictEqual(results[1].ttl, 0);
      assert.ok(results[2].ttl > 0);
    });
  });

  describe('acquireLock() expiry + concurrency (doc 16)', () => {
    it('steals an expired lock immediately, without waiting for the TTL reaper', async () => {
      const name = 'reaper-lock';
      // A logically-expired doc the TTL monitor hasn't reaped yet.
      await Lock.create({ _id: name, expiredAt: new Date(Date.now() - 1000) });

      const result = await Lock.acquireLock(name, testTtl);
      assert.strictEqual(result, true);

      const data = await Lock.getLockData(name);
      assert.ok(data.ttl > 0); // expiry was pushed into the future
    });

    it('does not steal a live (unexpired) lock', async () => {
      const name = 'live-lock';
      assert.strictEqual(await Lock.acquireLock(name, testTtl), true);
      assert.strictEqual(await Lock.acquireLock(name, testTtl), false);
      assert.strictEqual(await Lock.releaseLock(name), true);
      assert.strictEqual(await Lock.acquireLock(name, testTtl), true);
    });

    it('grants exactly one winner under concurrent contention', async () => {
      const name = 'concurrency-lock';
      const results = await Promise.all(
        Array.from({ length: 10 }, () => Lock.acquireLock(name, testTtl)),
      );
      assert.strictEqual(results.filter((r) => r === true).length, 1);
    });
  });

  describe('waitForUnlock()', () => {
    it('should resolve immediately if lock does not exist', async () => {
      await assert.strictEqual(
        await Lock.waitForUnlock('non-existent'),
        undefined,
      );
    });

    it('should wait until lock is released', { timeout: 3000 }, async () => {
      await Lock.acquireLock(testLockName);
      let unlocked = false;

      // Start waiting for unlock
      const waitPromise = Lock.waitForUnlock(testLockName).then(() => {
        unlocked = true;
      });

      // Release lock after short delay
      setTimeout(async () => {
        await Lock.releaseLock(testLockName);
      }, 100);

      await waitPromise;
      assert.strictEqual(unlocked, true);
    });

    it('resolves via the post-live re-check when the lock is already gone', async () => {
      const name = 'delete-recheck-lock';
      await Lock.acquireLock(name);
      await Lock.releaseLock(name);
      // The doc is already gone before the stream goes live. The existence
      // re-check runs only once the stream is confirmed live and resolves,
      // rather than waiting on a delete that has already happened.
      await assert.strictEqual(await Lock.waitForUnlock(name), undefined);
    });

    it('resolves when the stored lock has expired but the TTL reaper has not removed it', {
      timeout: 3000,
    }, async () => {
      const name = 'expired-wait-lock';
      await Lock.create({ _id: name, expiredAt: new Date(Date.now() - 1000) });

      try {
        await assert.strictEqual(
          await Lock.waitForUnlock(name, 500),
          undefined,
        );
      } finally {
        await Lock.deleteOne({ _id: name });
      }
    });

    it('resolves at a live lock expiry without waiting for the TTL reaper', {
      timeout: 4000,
    }, async () => {
      const name = 'expires-during-wait-lock';
      await Lock.acquireLock(name, 1);

      try {
        await assert.strictEqual(
          await Lock.waitForUnlock(name, 3000),
          undefined,
        );
      } finally {
        await Lock.deleteOne({ _id: name });
      }
    });

    it('observes a delete landing in the existence-check → stream-open window', {
      timeout: 3000,
    }, async () => {
      const name = 'delete-race-lock';
      await Lock.acquireLock(name);

      // Force the delete to commit exactly when the existence read resolves,
      // i.e. inside the historical race window. With the pre-fix ordering
      // (findOne first, THEN attach the listener) the cursor's start point
      // lands after the delete, the 'change' never arrives, and the no-timeout
      // promise hangs — this test then fails via its own timeout. The fix runs
      // the existence check only after the stream is live, so the delete is
      // observed and the promise resolves.
      const spy = mockImplementationOnce(mock.method(Lock, 'findOne'), (() =>
        Lock.releaseLock(name).then(() => ({
          _id: name,
          expiredAt: new Date(Date.now() + 10_000),
        }))) as never);

      try {
        await assert.strictEqual(await Lock.waitForUnlock(name), true);
      } finally {
        spy.mock.restore();
      }
    });

    it('rejects after timeoutMs while a lock is still held', {
      timeout: 3000,
    }, async () => {
      const name = 'timeout-lock';
      await Lock.acquireLock(name, testTtl);
      await assertRejectsLike(Lock.waitForUnlock(name, 50), /timed out/);
      await Lock.releaseLock(name);
    });
  });
});
