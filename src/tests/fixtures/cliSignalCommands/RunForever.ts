import fs from 'node:fs';
import AbstractCommand from '../../../modules/AbstractCommand.ts';

/** Runs until the process ends; no grace period. */
class RunForever extends AbstractCommand {
  static get description(): string {
    return 'Fixture command that never returns';
  }

  static isShouldInitModels = false;

  static isShouldGetModelPaths = false;

  async run(): Promise<boolean> {
    setInterval(() => {}, 2 ** 30);
    fs.writeSync(1, 'COMMAND_RUNNING\n');
    return new Promise(() => {});
  }
}

export default RunForever;
