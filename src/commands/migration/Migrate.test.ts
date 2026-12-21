import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { appInstance } from '../../helpers/appInstance.ts';
import type { TLock } from '../../models/Lock.ts';
import type { TMigration } from '../../models/Migration.ts';
import { assertCalledTimes } from '../../tests/assertions.ts';
import { migrationRunLog } from '../../tests/fixtures/migrationRecorder.ts';
import FirstMigration from '../../tests/fixtures/migrations/100_a.ts';
import { mockImplementation } from '../../tests/mocks.ts';
import Migrate from './Migrate.ts';

const fixtureMigrations = fileURLToPath(
  new URL('../../tests/fixtures/migrations/', import.meta.url),
);
// Subfolder-organized migrations: `2024/2000_x.ts` must order by its basename
// timestamp (between 1000 and 3000), not by the folder-relative path.
const fixtureOrdering = fileURLToPath(
  new URL('../../tests/fixtures/migrationsOrdering/', import.meta.url),
);
// Holds a hand-added `AddIndex.ts` with no `<timestamp>_` prefix alongside a
// valid migration — the whole run must refuse before executing either.
const fixtureMalformed = fileURLToPath(
  new URL('../../tests/fixtures/migrationsMalformed/', import.meta.url),
);

describe('Migrate command (doc 15)', () => {
  let Migration: TMigration;
  let Lock: TLock;
  let originalMigrationsFolder: string;

  before(() => {
    Migration = appInstance.getModel('Migration') as unknown as TMigration;
    Lock = appInstance.getModel('Lock') as unknown as TLock;
    originalMigrationsFolder = appInstance.foldersConfig.migrations;
    appInstance.foldersConfig.migrations = fixtureMigrations;
  });

  after(() => {
    appInstance.foldersConfig.migrations = originalMigrationsFolder;
  });

  beforeEach(async () => {
    migrationRunLog.length = 0;
    await Migration.deleteMany({});
    await Lock.deleteMany({ _id: 'migrations' });
  });

  const strict = parseArgs({
    args: ['--fail-on-lock'],
    options: Migrate.commandArguments,
  }).values;
  const runMigrate = (args = {}) => new Migrate(appInstance, {}, args).run();

  // Point discovery at a specific fixture folder for one run, then restore, so
  // the ordering/validation fixtures don't leak into the other tests.
  const runMigrateFrom = async (folder: string) => {
    const previous = appInstance.foldersConfig.migrations;
    appInstance.foldersConfig.migrations = folder;
    try {
      return await runMigrate();
    } finally {
      appInstance.foldersConfig.migrations = previous;
    }
  };

  it('runs a branch-merged migration whose timestamp predates the last applied one', async () => {
    // `200_b` was applied on main; `100_a` merges in later with an OLDER stamp.
    await Migration.create({ migrationFile: '200_b.ts' });

    const result = await runMigrate();

    assert.strictEqual(result, true);
    assert.deepStrictEqual(migrationRunLog, ['100_a.ts']); // ran, despite older stamp
    const applied = await Migration.distinct('migrationFile');
    assert.deepStrictEqual(applied.sort(), ['100_a.ts', '200_b.ts']);
  });

  it('runs nothing when every migration is already applied', async () => {
    await Migration.create({ migrationFile: '100_a.ts' });
    await Migration.create({ migrationFile: '200_b.ts' });

    assert.strictEqual(await runMigrate(strict), true);

    assert.deepStrictEqual(migrationRunLog, []);
  });

  it('recognizes an applied JavaScript migration after switching to TypeScript', async () => {
    await Migration.create({ migrationFile: '100_a.js' });

    await runMigrate();

    assert.deepStrictEqual(migrationRunLog, ['200_b.ts']);
    assert.deepStrictEqual((await Migration.distinct('migrationFile')).sort(), [
      '100_a.js',
      '200_b.ts',
    ]);
  });

  it('runs all pending migrations in filename-timestamp order', async () => {
    assert.strictEqual(await runMigrate(strict), true);

    assert.deepStrictEqual(migrationRunLog, ['100_a.ts', '200_b.ts']);
  });

  it('orders a subfolder migration by its basename timestamp, not its path', async () => {
    // Discovery is recursive, so `2024/2000_x.ts` arrives as a folder-relative
    // path. Ordering by the basename prefix must slot it between 1000 and 3000.
    const result = await runMigrateFrom(fixtureOrdering);

    assert.strictEqual(result, true);
    assert.deepStrictEqual(migrationRunLog, [
      '1000_a.ts',
      '2000_x.ts',
      '3000_b.ts',
    ]);
  });

  it('refuses the whole run when a pending migration name has no timestamp prefix', async () => {
    const migrate = new Migrate(appInstance, {}, {});
    const errorSpy = mockImplementation(
      mock.method(migrate.logger, 'error'),
      () => migrate.logger,
    );
    const previous = appInstance.foldersConfig.migrations;
    appInstance.foldersConfig.migrations = fixtureMalformed;

    let result: boolean;
    try {
      result = await migrate.run();
    } finally {
      appInstance.foldersConfig.migrations = previous;
    }

    assert.strictEqual(result, false);
    // Nothing runs — not even the well-named sibling — and nothing is journaled.
    assert.deepStrictEqual(migrationRunLog, []);
    assert.deepStrictEqual(await Migration.distinct('migrationFile'), []);
    assertCalledTimes(errorSpy, 1);
    // winston's overloaded `error()` types its first argument as `object`;
    // the command always logs a string message.
    const [errorMessage]: readonly unknown[] = errorSpy.mock.calls[0].arguments;
    assert.ok(typeof errorMessage === 'string');
    assert.ok(errorMessage.includes('AddIndex.ts'));
  });

  it('fails on contention only when requested, even with warnings muted', async (t) => {
    assert.ok(await Lock.acquireLock('migrations', 600));
    const command = new Migrate(appInstance, {}, {});
    t.mock.method(command.logger, 'warn', () => {});
    assert.strictEqual(await command.run(), true);
    command.args = strict;
    assert.strictEqual(await command.run(), false);
    assert.deepStrictEqual(migrationRunLog, []);
    assert.ok(await Lock.releaseLock('migrations'));
  });

  it('keeps renewing during up() and stops when the run ends', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const renew = mock.fn(async () => true);
    t.mock.method(Lock, 'acquireLease', async () => ({
      renew,
      release: async () => true,
    }));
    t.mock.method(FirstMigration.prototype, 'up', async () => {
      renew.mock.resetCalls();
      t.mock.timers.tick(599_000);
      await setImmediate();
      assert.ok(renew.mock.callCount() > 0);
    });

    assert.strictEqual(await runMigrate(), true);
    renew.mock.resetCalls();
    t.mock.timers.tick(600_000);
    await setImmediate();
    assertCalledTimes(renew, 0);
  });

  it('treats a failed heartbeat as lost ownership even if Mongo recovers', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const lease = await Lock.acquireLease('migrations', 600);
    assert.ok(lease);
    t.mock.method(Lock, 'acquireLease', async () => lease);
    t.mock.method(FirstMigration.prototype, 'up', async () => {
      t.mock.method(
        lease,
        'renew',
        async () => {
          throw new Error('connection lost');
        },
        { times: 1 },
      );
      t.mock.timers.tick(200_000);
      await setImmediate();
    });

    assert.strictEqual(await runMigrate(), false);
    assert.deepStrictEqual(await Migration.distinct('migrationFile'), []);
    assert.strictEqual(await Lock.exists({ _id: 'migrations' }), null);
  });

  it('stops before journaling or running another file after takeover', async (t) => {
    t.mock.method(FirstMigration.prototype, 'up', async () => {
      migrationRunLog.push('100_a.ts');
      await Lock.updateOne({ _id: 'migrations' }, { expiredAt: new Date(0) });
      assert.ok(await Lock.acquireLease('migrations', 600));
    });

    assert.strictEqual(await runMigrate(), false);
    assert.deepStrictEqual(migrationRunLog, ['100_a.ts']);
    assert.deepStrictEqual(await Migration.distinct('migrationFile'), []);
    assert.ok(await Lock.exists({ _id: 'migrations' }));
  });

  it('releases the lock and preserves the original migration error in strict mode', async (t) => {
    t.mock.method(FirstMigration.prototype, 'up', async () => {
      throw new Error('migration failed');
    });

    await assert.rejects(runMigrate(strict), /migration failed/);
    assert.deepStrictEqual(await Migration.distinct('migrationFile'), []);
    assert.strictEqual(await Lock.exists({ _id: 'migrations' }), null);

    t.mock.method(Lock, 'deleteOne', async () => {
      throw new Error('release failed');
    });
    await assert.rejects(runMigrate(strict), /migration failed/);
  });
});
