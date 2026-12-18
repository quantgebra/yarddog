import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { LocalTarget } from "@quantgebra/yarddog-config/automation/config/LocalTarget.ts";
import { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";
import type { TargetExecutor } from "@quantgebra/yarddog-runtime/automation/TargetExecutor.ts";
import { LocalTargetExecutor } from "@quantgebra/yarddog-runtime/automation/targets/LocalTargetExecutor.ts";
import { SshTargetExecutor } from "@quantgebra/yarddog-runtime/automation/targets/SshTargetExecutor.ts";

// =====================================================================================================================
// the executors of the types of target, by the name of the type, which is how the runtime finds what runs commands on a
// target
export class TargetExecutors {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the executors of the types that the program has: local and ssh
    public static builtIn(): TargetExecutors {
        const result: TargetExecutors = new TargetExecutors();

        result.register(LocalTarget.TYPE, new LocalTargetExecutor());
        result.register(SshTarget.TYPE, new SshTargetExecutor());

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the executors, by the name of the type of target
    private readonly executors: Map<string, TargetExecutor<never>> = new Map();

    // -----------------------------------------------------------------------------------------------------------------
    // has the executor run commands on the targets of the type, in place of one that was there
    public register<TTarget extends Target>(type: string, executor: TargetExecutor<TTarget>): void {
        this.executors.set(type, executor);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the executor for the target's type; a type that has none fails, naming the target
    public executorFor(target: Target): TargetExecutor<Target> {
        const executor: TargetExecutor<never> | undefined = this.executors.get(target.type);

        if (executor === undefined) {
            throw new Error(
                `Nothing can run commands on the target "${target.name}", which is of type "${target.type}".`,
            );
        }

        return executor as TargetExecutor<Target>;
    }
}
