import { mock } from 'node:test';
import mongoose from 'mongoose';

/**
 * Replace `mongoose.connect` and the default connection until `restore()`, so a
 * fresh `Server` runs its connect without a database and without touching the
 * test server's live connection. `connect` records its arguments and resolves,
 * or rejects with `reject` when given.
 */
export const stubMongooseConnect = ({ reject }: { reject?: Error } = {}) => {
  const calls: Array<{ uri: string; options: Record<string, unknown> }> = [];
  // Mongoose's default connection is `connections[0]`; an idle stand-in makes
  // the connect run instead of reusing the live one.
  const idle = { readyState: 0, on: () => idle, close: async () => {} };
  const saved = mongoose.connections.splice(
    0,
    mongoose.connections.length,
    idle as unknown as mongoose.Connection,
  );
  const connect = mock.method(
    mongoose,
    'connect',
    async (uri: string, options: Record<string, unknown>) => {
      calls.push({ uri, options });
      if (reject) {
        throw reject;
      }
      return mongoose;
    },
  );
  return {
    calls,
    restore: () => {
      connect.mock.restore();
      mongoose.connections.splice(0, mongoose.connections.length, ...saved);
    },
  };
};
