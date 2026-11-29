import type { ConnectOptions } from 'mongoose';

export default {
  connectionString: process.env.MONGO_DSN,
  /**
   * Driver options for `mongoose.connect`, for every entry point (for example
   * `{ socketTimeoutMS: 30_000 }`), passed as given. An `appName` here wins
   * over `MONGO_APP_NAME` (which the CLI sets for each command). When the
   * connection string sets the same option, the MongoDB driver resolves it.
   */
  options: {} as ConnectOptions,
  /**
   * Merged over `options` key by key (not deep) when the process runs a CLI
   * command, for example `{ socketTimeoutMS: 0 }` for long migrations. A key
   * set to `undefined` removes the option, so the connection string decides.
   */
  cliOptions: {} as ConnectOptions,
};
