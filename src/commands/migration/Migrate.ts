import path from 'node:path';
import * as url from 'node:url';
import type { TLock } from '../../models/Lock.ts';
import type { TMigration } from '../../models/Migration.ts';
import AbstractCommand from '../../modules/AbstractCommand.ts';

const leaseSeconds = 600;
const migrationIdentity = (file: string) => file.replace(/\.[jt]s$/, '');

class Migrate extends AbstractCommand {
  static get description() {
    return 'Run all pending migrations';
  }

  static get commandArguments() {
    return {
      'fail-on-lock': {
        type: 'boolean' as const,
        description:
          'Fail instead of skipping when another migration run holds the lock',
      },
    };
  }

  async run() {
    const dirname = url.fileURLToPath(new URL('.', import.meta.url));

    const files = await this.getFilesPathWithInheritance(
      path.join(dirname, '/../../migrations'),
      this.app.foldersConfig.migrations,
    );
    const MigrationModel = this.app.getModel(
      'Migration',
    ) as unknown as TMigration;
    const LockModel = this.app.getModel('Lock') as unknown as TLock;

    // The CLI disables autoIndex. Ensure TTL cleanup and journal uniqueness.
    await Promise.all([
      LockModel.createIndexes(),
      MigrationModel.createIndexes(),
    ]);

    const lease = await LockModel.acquireLease('migrations', leaseSeconds);
    if (!lease) {
      if (this.args['fail-on-lock']) {
        this.logger?.error('Another migration run holds the lock');
        return false;
      }
      this.logger?.warn('Another migration run holds the lock — skipping');
      return true;
    }

    // Serialize the heartbeat with the checks around up(). A failed renewal
    // ends this run even if the database becomes reachable again.
    let ownership = Promise.resolve(true);
    const renew = () => {
      ownership = ownership
        .then((held) => held && lease.renew())
        .catch((error) => {
          this.logger?.error('Could not renew the migration lock', error);
          return false;
        });
      return ownership;
    };
    const heartbeat = setInterval(renew, (leaseSeconds * 1000) / 3);
    heartbeat.unref();
    let migrated = 0;
    let completed = false;
    try {
      // A branch merge can bring in migrations older than the last applied one.
      const applied = new Set(
        (await MigrationModel.distinct('migrationFile')).map(migrationIdentity),
      );

      // Sort by the timestamp in the basename, including nested migrations.
      const pending = files
        .filter((f) => !applied.has(migrationIdentity(f.file)))
        .map((f) => {
          const prefix = /^(\d+)_/.exec(path.basename(f.file));
          return { ...f, order: prefix ? Number(prefix[1]) : NaN };
        });

      // Reject the whole batch before any writes if the ordering is ambiguous.
      const malformed = pending.filter((f) => Number.isNaN(f.order));
      if (malformed.length > 0) {
        this.logger?.error(
          `Refusing to run migrations — these files are not named <timestamp>_name: ${malformed
            .map((f) => f.file)
            .join(', ')}`,
        );
        return false;
      }

      pending.sort((a, b) => a.order - b.order || a.file.localeCompare(b.file));

      // up() and the journal write are separate. A crash or lost lease can
      // leave unrecorded changes, so each migration must remain idempotent.
      for (const migration of pending) {
        const { default: MigrationCommand } = await import(migration.path);
        if (!(await renew())) {
          break;
        }
        this.logger?.info(`=== Start migration ${migration.file} ===`);
        await new MigrationCommand(this.app).up();
        if (!(await renew())) {
          break;
        }
        await MigrationModel.create({ migrationFile: migration.file });
        migrated++;
      }
    } finally {
      clearInterval(heartbeat);
      const held = await ownership;
      try {
        completed = (await lease.release()) && held;
      } catch (error) {
        // Preserve the original failure if up() also threw.
        this.logger?.error('Could not release the migration lock', error);
      }
    }

    if (!completed) {
      this.logger?.error('Migration lock lost. Run incomplete.');
      return false;
    }
    this.logger?.info(`=== Migration Finished. Migrated ${migrated} files ===`);
    return true;
  }
}

export default Migrate;
