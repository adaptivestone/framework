import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Cli from '../../Cli.ts';

// Standalone CLI entry used by cliSignals.test.ts. Runs `process.argv[2]` from
// `cliSignalCommands/` in a child process, so real signals and exit codes can
// be observed. No database: the fixture commands skip model init. Markers are
// written synchronously to fd 1 so they are flushed before any exit.
const here = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
const srcRoot = path.resolve(here, '../..');
const f = (...p: string[]) => path.resolve(srcRoot, ...p);

const cli = new Cli({
  folders: {
    config: f('config'),
    controllers: f('controllers'),
    models: f('models'),
    emails: f('services/messaging/email/templates'),
    locales: f('locales'),
    commands: path.resolve(here, 'cliSignalCommands'),
    migrations: f('migrations'),
  },
});

cli.app.events.on('shutdown', () => {
  fs.writeSync(1, 'SHUTDOWN_EVENT_FIRED\n');
});

if (process.env.CLI_FIXTURE_PRE_RUN) {
  // App code between `new Cli()` and `cli.run()` that never finishes.
  await cli.server.init({ isSkipModelInit: true, isSkipModelLoading: true });
  setInterval(() => {}, 2 ** 30);
  fs.writeSync(1, 'PRE_RUN_WAITING\n');
  await new Promise(() => {});
}

const result = await cli.run();
fs.writeSync(1, `CLI_RESULT ${result}\n`);
process.exit(result ? 0 : 1);
