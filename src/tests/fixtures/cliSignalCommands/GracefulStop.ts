import { once } from 'node:events';
import fs from 'node:fs';
import AbstractCommand from '../../../modules/AbstractCommand.ts';

/** Stops when `this.signal` aborts and returns `!--fail`. */
class GracefulStop extends AbstractCommand {
  static get description(): string {
    return 'Fixture command that stops within its grace period';
  }

  static isShouldInitModels = false;

  static isShouldGetModelPaths = false;

  static stopGracePeriodMs = 10_000;

  static get commandArguments() {
    return {
      fail: {
        type: 'boolean' as const,
        description: 'Return false after stopping',
      },
    };
  }

  async run(): Promise<boolean> {
    const keepAlive = setInterval(() => {}, 2 ** 30);
    fs.writeSync(1, 'COMMAND_RUNNING\n');
    await once(this.signal, 'abort');
    clearInterval(keepAlive);
    fs.writeSync(1, 'COMMAND_STOPPED\n');
    return !this.args.fail;
  }
}

export default GracefulStop;
