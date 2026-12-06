import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertTextMatch, assertTextNotMatch } from './assertions.ts';

// The standalone CLI runs in a child process: only there can a real signal be
// sent and the exit code observed. Each test waits for a marker before it
// signals, so nothing depends on a sleep.
const fixture = fileURLToPath(
  new URL('./fixtures/cliSignals.ts', import.meta.url),
);

const childEnv = (extra: Record<string, string> = {}) => {
  const env = { ...process.env } as NodeJS.ProcessEnv;
  // Run the real signal-handler path, which test processes skip.
  env.FRAMEWORK_TEST = undefined;
  env.LOGGER_CONSOLE_LEVEL = 'info';
  return { ...env, ...extra };
};

const running: ChildProcess[] = [];

const spawnCli = (args: string[], extraEnv?: Record<string, string>) => {
  const child = spawn('node', [fixture, ...args], { env: childEnv(extraEnv) });
  running.push(child);
  let out = '';
  child.stdout?.on('data', (d) => {
    out += d.toString();
  });
  child.stderr?.on('data', (d) => {
    out += d.toString();
  });
  return { child, getOutput: () => out };
};

const waitForMarker = (
  child: ChildProcess,
  getOutput: () => string,
  re: RegExp,
  timeoutMs = 20000,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(interval);
      child.off('exit', onExit);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${re}.\n${getOutput()}`));
    }, timeoutMs);
    const interval = setInterval(() => {
      if (re.test(getOutput())) {
        cleanup();
        resolve();
      }
    }, 20);
    const onExit = () => {
      cleanup();
      if (re.test(getOutput())) {
        resolve();
      } else {
        reject(new Error(`Exited before ${re}.\n${getOutput()}`));
      }
    };
    child.once('exit', onExit);
  });

const waitForExit = (
  child: ChildProcess,
  getOutput: () => string,
  timeoutMs = 20000,
): Promise<{ code: number | null; signal: NodeJS.Signals | null }> =>
  new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timed out waiting for exit.\n${getOutput()}`));
    }, timeoutMs);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });

describe('standalone CLI — SIGTERM / SIGINT', () => {
  afterEach(() => {
    for (const c of running) {
      if (c.exitCode === null && c.signalCode === null) {
        c.kill('SIGKILL');
      }
    }
    running.length = 0;
  });

  it('a signal during startup emits shutdown and exits 143', async () => {
    const { child, getOutput } = spawnCli(['stallstartup']);
    await waitForMarker(child, getOutput, /STARTUP_STALLED/);

    child.kill('SIGTERM');
    const { code, signal } = await waitForExit(child, getOutput);

    assert.strictEqual(signal, null, getOutput());
    assert.strictEqual(code, 143, getOutput());
    assertTextMatch(getOutput(), /SHUTDOWN_EVENT_FIRED/);
    assertTextNotMatch(getOutput(), /CLI_RESULT/);
  });

  it('a signal during app code before run() emits shutdown and exits 143', async () => {
    const { child, getOutput } = spawnCli([], { CLI_FIXTURE_PRE_RUN: '1' });
    await waitForMarker(child, getOutput, /PRE_RUN_WAITING/);

    child.kill('SIGTERM');
    const { code, signal } = await waitForExit(child, getOutput);

    assert.strictEqual(signal, null, getOutput());
    assert.strictEqual(code, 143, getOutput());
    assertTextMatch(getOutput(), /SHUTDOWN_EVENT_FIRED/);
    assertTextNotMatch(getOutput(), /CLI_RESULT/);
  });

  for (const [sig, expected] of [
    ['SIGTERM', 143],
    ['SIGINT', 130],
  ] as const) {
    it(`a command without a grace period stops at once on ${sig} (${expected})`, async () => {
      const { child, getOutput } = spawnCli(['runforever']);
      await waitForMarker(child, getOutput, /COMMAND_RUNNING/);

      child.kill(sig);
      const { code, signal } = await waitForExit(child, getOutput);

      assert.strictEqual(signal, null, getOutput());
      assert.strictEqual(code, expected, getOutput());
      assertTextMatch(getOutput(), /SHUTDOWN_EVENT_FIRED/);
      assertTextNotMatch(getOutput(), /CLI_RESULT/);
    });
  }

  for (const [args, expectedCode, expectedResult] of [
    [[], 0, 'true'],
    [['--fail'], 1, 'false'],
  ] as const) {
    it(`a command that stops within its period exits by its return value (${expectedCode})`, async () => {
      const { child, getOutput } = spawnCli(['gracefulstop', ...args]);
      await waitForMarker(child, getOutput, /COMMAND_RUNNING/);

      child.kill('SIGTERM');
      const { code, signal } = await waitForExit(child, getOutput);

      assert.strictEqual(signal, null, getOutput());
      assert.strictEqual(code, expectedCode, getOutput());
      assertTextMatch(getOutput(), /SIGTERM received — stopping/);
      assertTextMatch(getOutput(), /COMMAND_STOPPED/);
      assertTextMatch(getOutput(), /SHUTDOWN_EVENT_FIRED/);
      assertTextMatch(getOutput(), new RegExp(`CLI_RESULT ${expectedResult}`));
    });
  }

  it('a command still running when its period runs out exits 143', async () => {
    const { child, getOutput } = spawnCli(['ignorestop']);
    await waitForMarker(child, getOutput, /COMMAND_RUNNING/);

    const signalledAt = Date.now();
    child.kill('SIGTERM');
    const { code, signal } = await waitForExit(child, getOutput);

    assert.strictEqual(signal, null, getOutput());
    assert.strictEqual(code, 143, getOutput());
    // The 300ms period passed first (timers may fire a little early).
    assert.ok(Date.now() - signalledAt >= 250, getOutput());
    assertTextMatch(getOutput(), /COMMAND_ABORTED/);
    assertTextMatch(getOutput(), /SHUTDOWN_EVENT_FIRED/);
    assertTextNotMatch(getOutput(), /CLI_RESULT/);
  });

  it('a second signal exits at once', async () => {
    const { child, getOutput } = spawnCli(['ignorestop'], {
      CLI_FIXTURE_GRACE_MS: '60000',
    });
    await waitForMarker(child, getOutput, /COMMAND_RUNNING/);

    child.kill('SIGTERM');
    await waitForMarker(child, getOutput, /COMMAND_ABORTED/);
    child.kill('SIGTERM');
    const { code, signal } = await waitForExit(child, getOutput, 5000);

    assert.strictEqual(signal, null, getOutput());
    assert.strictEqual(code, 143, getOutput());
    assertTextNotMatch(getOutput(), /CLI_RESULT/);
  });

  it('a command that has not installed its own handler yet stops with 143', async () => {
    const { child, getOutput } = spawnCli(['ownhandler']);
    await waitForMarker(child, getOutput, /COMMAND_RUNNING/);

    child.kill('SIGTERM');
    const { code, signal } = await waitForExit(child, getOutput);

    assert.strictEqual(signal, null, getOutput());
    assert.strictEqual(code, 143, getOutput());
    assertTextMatch(getOutput(), /SHUTDOWN_EVENT_FIRED/);
    assertTextNotMatch(getOutput(), /OWN_HANDLER/);
  });

  it('a command that installed its own handler while running keeps the signal', async () => {
    const { child, getOutput } = spawnCli(['ownhandler']);
    await waitForMarker(child, getOutput, /COMMAND_RUNNING/);
    // The handler is added after the CLI's own: checked when the signal arrives.
    child.stdin?.write('claim\n');
    await waitForMarker(child, getOutput, /HANDLER_INSTALLED/);

    child.kill('SIGTERM');
    const { code, signal } = await waitForExit(child, getOutput);

    assert.strictEqual(signal, null, getOutput());
    assert.strictEqual(code, 0, getOutput());
    assertTextMatch(getOutput(), /OWN_HANDLER/);
    assertTextNotMatch(getOutput(), /SIGTERM received — stopping/);
    assertTextMatch(getOutput(), /SHUTDOWN_EVENT_FIRED/);
    assertTextMatch(getOutput(), /CLI_RESULT true/);
  });
});
