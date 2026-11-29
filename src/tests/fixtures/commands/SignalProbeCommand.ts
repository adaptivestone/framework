import AbstractCommand from '../../../modules/AbstractCommand.ts';

export const probe: {
  signal?: AbortSignal;
  onRun?: () => void;
} = {};

/** Records the stop signal it receives and calls `probe.onRun` while running. No Mongo. */
class SignalProbeCommand extends AbstractCommand {
  static get description(): string {
    return 'Fixture command that records its stop signal';
  }

  static isShouldInitModels = false;

  static isShouldGetModelPaths = false;

  async run(): Promise<boolean> {
    probe.signal = this.signal;
    probe.onRun?.();
    return true;
  }
}

export default SignalProbeCommand;
