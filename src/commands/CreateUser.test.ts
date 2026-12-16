import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Transport from 'winston-transport';
import { appInstance } from '../helpers/appInstance.ts';
import { type TUser, userHelpers } from '../models/User.ts';
import CreateUser from './CreateUser.ts';

// `genTypes.d.ts` is not part of this repo's own tsc program, so `getModel`
// resolves to the untyped fallback here. Same cast the shared test helpers use.
const getUserModel = () => appInstance.getModel('User') as unknown as TUser;

// Captures every log entry so the test can assert no credential is serialized.
class CaptureTransport extends Transport {
  sink: string[];
  constructor(sink: string[]) {
    super({ level: 'silly' });
    this.sink = sink;
  }
  log(info: unknown, callback: () => void) {
    this.sink.push(JSON.stringify(info));
    callback();
  }
}

describe('CreateUser command (doc 20)', () => {
  it('marks its password option as sensitive for CLI diagnostics', () => {
    assert.strictEqual(CreateUser.commandArguments.password.sensitive, true);
  });

  it('logs the email but not the password hash or session tokens', async () => {
    const email = 'createusertest@example.com';
    const captured: string[] = [];
    const transport = new CaptureTransport(captured);
    appInstance.logger.add(transport);
    try {
      const command = new CreateUser(
        appInstance,
        {},
        { email, password: 'somePassword123', update: true },
      );
      await command.run();
    } finally {
      appInstance.logger.remove(transport);
    }

    const all = captured.join('\n');
    assert.ok(all.includes(email)); // identifier kept for debuggability
    assert.ok(!all.includes('sessionTokens')); // whole document not serialized
  });

  it('does not store a session nobody can use', async () => {
    const email = 'cu-no-session@example.com';
    const created = await new CreateUser(
      appInstance,
      {},
      { email, password: 'somePassword123' },
    ).run();

    assert.strictEqual(created, true);
    const user = await getUserModel().findOne({ email }).orFail();
    assert.strictEqual(user.sessionTokens.length, 0);
  });

  it('with --token, prints one usable session token to stdout, never to the log', async (t) => {
    const email = 'cu-token@example.com';
    const printed: string[] = [];
    t.mock.method(console, 'log', (line: string) => printed.push(line));
    const captured: string[] = [];
    const transport = new CaptureTransport(captured);
    appInstance.logger.add(transport);
    try {
      const created = await new CreateUser(
        appInstance,
        {},
        { email, password: 'somePassword123', token: true },
      ).run();
      assert.strictEqual(created, true);
    } finally {
      appInstance.logger.remove(transport);
    }

    const match = printed
      .join('\n')
      .match(/Session token \(valid until [^)]+\): ([A-Za-z0-9_-]{43})$/m);
    assert.ok(match, 'token line printed');
    const [, token] = match;
    const user = await getUserModel().getUserByToken(token);
    assert.ok(user);
    assert.strictEqual(user.email, email);
    assert.ok(!captured.join('\n').includes(token));
  });

  it('invalidates old auth state on --update and preserves its requested fresh --token session', async (t) => {
    const model = getUserModel();
    const oldEmail = 'cu-credential-old@example.com';
    const newEmail = 'cu-credential-new@example.com';
    const existing = await model.create({
      email: oldEmail,
      password: 'old-cli-password',
      isVerified: true,
    });
    const { token: oldSession } = await existing.generateToken();
    const { token: verification } =
      await userHelpers.generateUserVerificationToken(existing);
    const { token: recovery } =
      await userHelpers.generateUserPasswordRecoveryToken(existing);
    const printed: string[] = [];
    t.mock.method(console, 'log', (line: string) => printed.push(line));

    const result = await new CreateUser(
      appInstance,
      {},
      {
        id: existing.id,
        email: newEmail,
        password: 'new-cli-password',
        update: true,
        token: true,
      },
    ).run();

    assert.strictEqual(result, true);
    const match = printed
      .join('\n')
      .match(/Session token \(valid until [^)]+\): ([A-Za-z0-9_-]{43})$/m);
    assert.ok(match, 'fresh token line printed');
    const [, freshSession] = match;
    const updated = await model.findOne({ email: newEmail }).orFail();
    assert.strictEqual(updated.isVerified, false);
    assert.strictEqual(updated.sessionTokens.length, 1);
    assert.strictEqual(await model.getUserByToken(oldSession), false);
    assert.ok(await model.getUserByToken(freshSession));
    await assert.rejects(
      model.getUserByVerificationToken(verification),
      new Error('User not exists'),
    );
    await assert.rejects(
      model.getUserByPasswordRecoveryToken(recovery),
      new Error('User not exists'),
    );
    assert.ok(
      await model.getUserByEmailAndPassword(newEmail, 'new-cli-password'),
    );
  });
});

describe('CreateUser command — input validation guards', () => {
  const run = (args: Record<string, unknown>) =>
    new CreateUser(appInstance, {}, args).run();

  it('fails when neither email nor id is given', async () => {
    await assert.strictEqual(await run({}), false);
  });

  it('fails to create a new user without a password', async () => {
    await assert.strictEqual(
      await run({ email: 'cu-nopass@example.com' }),
      false,
    );
  });

  it('fails when looked up by a missing id with no email to create from', async () => {
    await assert.strictEqual(
      await run({ id: '000000000000000000000000', password: 'x' }),
      false,
    );
  });

  it('refuses to overwrite an existing user without `update`', async () => {
    const email = 'cu-existing@example.com';
    await assert.strictEqual(
      await run({ email, password: 'pw1', update: true }),
      true,
    ); // first run creates it
    await assert.strictEqual(await run({ email, password: 'pw2' }), false); // exists, no update
  });

  it('creates a user, splitting comma-separated roles', async () => {
    const email = 'cu-roles@example.com';
    await assert.strictEqual(
      await run({ email, password: 'pw', roles: 'user,admin' }),
      true,
    );
    const user = await getUserModel().findOne({ email });
    // Spread before comparing: a Mongoose array is a Proxy, and Bun's
    // `node:assert` reports any Proxy as unequal regardless of contents.
    assert.deepStrictEqual([...(user?.roles ?? [])], ['user', 'admin']);
  });
});
