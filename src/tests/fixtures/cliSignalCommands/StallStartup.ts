import fs from 'node:fs';
import AbstractCommand from '../../../modules/AbstractCommand.ts';

// Importing this module never finishes, so the CLI stays in startup.
fs.writeSync(1, 'STARTUP_STALLED\n');
setInterval(() => {}, 2 ** 30);
await new Promise(() => {});

class StallStartup extends AbstractCommand {
  static get description(): string {
    return 'Fixture command whose module never finishes loading';
  }

  static isShouldInitModels = false;

  static isShouldGetModelPaths = false;
}

export default StallStartup;
