import fs from 'node:fs';
import AbstractCommand from '../../../modules/AbstractCommand.ts';

/**
 * Like a worker that takes over SIGTERM only once it claims work: it installs
 * its own handler when a line arrives on stdin, and returns true on SIGTERM.
 */
class OwnHandler extends AbstractCommand {
  static get description(): string {
    return 'Fixture command that installs its own SIGTERM handler later';
  }

  static isShouldInitModels = false;

  static isShouldGetModelPaths = false;

  async run(): Promise<boolean> {
    const stopped = new Promise<boolean>((resolve) => {
      process.stdin.once('data', () => {
        process.once('SIGTERM', () => {
          fs.writeSync(1, 'OWN_HANDLER\n');
          process.stdin.destroy();
          resolve(true);
        });
        fs.writeSync(1, 'HANDLER_INSTALLED\n');
      });
    });
    fs.writeSync(1, 'COMMAND_RUNNING\n');
    return stopped;
  }
}

export default OwnHandler;
