import fs from 'node:fs';
import AbstractCommand from '../../../modules/AbstractCommand.ts';

/** Sees `this.signal` abort but keeps running. Period: `CLI_FIXTURE_GRACE_MS` or 300ms. */
class IgnoreStop extends AbstractCommand {
  static get description(): string {
    return 'Fixture command that does not stop within its grace period';
  }

  static isShouldInitModels = false;

  static isShouldGetModelPaths = false;

  static stopGracePeriodMs = Number(process.env.CLI_FIXTURE_GRACE_MS || 300);

  async run(): Promise<boolean> {
    setInterval(() => {}, 2 ** 30);
    this.signal.addEventListener('abort', () => {
      fs.writeSync(1, 'COMMAND_ABORTED\n');
    });
    fs.writeSync(1, 'COMMAND_RUNNING\n');
    return new Promise(() => {});
  }
}

export default IgnoreStop;
