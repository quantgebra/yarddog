import { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { TargetExecutor, TargetRunOptions } from "@quantgebra/yarddog-runtime/automation/TargetExecutor.ts";
import { TargetExecutors } from "@quantgebra/yarddog-runtime/automation/TargetExecutors.ts";

// =====================================================================================================================
// a target for the tests that carries out what it is told to do itself, so that a test can say what happens when a
// command is run on a target without starting a process. It is of a type of its own, "runnable", which has the executor
// below.
export abstract class RunnableTarget extends Target {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the type that the targets of the tests are of
    public static readonly TYPE: string = "runnable";

    // -----------------------------------------------------------------------------------------------------------------
    // the executors of a runner that has targets of this kind in its tests: those of the program, and the one for these
    public static executors(): TargetExecutors {
        const result: TargetExecutors = TargetExecutors.builtIn();

        result.register(RunnableTarget.TYPE, new RunnableTargetExecutor());

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    constructor(targetJson: Omit<TargetJsonType, "type">) {
        super({
            ...targetJson,
            type: RunnableTarget.TYPE,
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what the target does with a command that it is given
    public abstract run(command: Command, options: TargetRunOptions): Promise<void>;
}

// =====================================================================================================================
// the executor of the targets of the tests, which asks the target to do it
export class RunnableTargetExecutor implements TargetExecutor<RunnableTarget> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    public async run(target: RunnableTarget, command: Command, options: TargetRunOptions): Promise<void> {
        await target.run(command, options);
    }
}
