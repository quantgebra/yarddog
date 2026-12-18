import type { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";

// =====================================================================================================================
// where a target executor sends what a command prints. The runtime implements it by writing log files, so the executor
// does not need to know about them.
export interface CommandOutput {

    // -----------------------------------------------------------------------------------------------------------------
    writeStdout(chunk: string | Buffer): void;

    // -----------------------------------------------------------------------------------------------------------------
    writeStderr(chunk: string | Buffer): void;

    // -----------------------------------------------------------------------------------------------------------------
    // settles once everything written so far has been stored, and fails if storing it failed
    waitForWrites(): Promise<void>;
}

// =====================================================================================================================
// what an executor is given with each command besides the command itself
export type TargetRunOptions = {
    runDirectory: string;
    output?: CommandOutput | undefined;
    sshDirectory?: string | undefined;
};

// =====================================================================================================================
// what runs commands on the targets of one type: a target is only what the configuration says about it, and the
// executor of its type does the work. The runtime finds the executor by the type of the target.
export interface TargetExecutor<TTarget extends Target> {

    // -----------------------------------------------------------------------------------------------------------------
    // runs the command in the folder of the run, which is named by the options and lives in the work directory of the
    // target. The command sees the run's folder as YARDDOG_WORK_DIR and the work directory itself as
    // YARDDOG_TARGET_DIR.
    run(target: TTarget, command: Command, options: TargetRunOptions): Promise<void>;
}
