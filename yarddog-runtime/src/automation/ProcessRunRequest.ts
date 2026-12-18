import type { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import type { Process } from "@quantgebra/yarddog-config/automation/config/Process.ts";
import * as requiredStringModule from "@quantgebra/yarddog-config/utils/requiredString.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { ResolvedVariables } from "@quantgebra/yarddog-config/automation/config/Variables.ts";

// =====================================================================================================================
type ProcessRunRequestInput<TSubject> = {
    process: Process<TSubject>;
    subject: TSubject;
    targets: Target[];
    resolveVariables: (target: Target) => ResolvedVariables;
    lockScope: string;
    source: string | undefined;
    requestedBy: string;
    requestedByName: string;
    requestedAt: string | undefined;
    labels: Record<string, string>;
    beforeSteps?: (() => Promise<void>) | undefined;
    runId?: string | undefined;
};

// =====================================================================================================================
// a request to run a process on behalf of a subject the automation code never reads. It is given the targets that the
// run may use, and each step of the process selects the ones it runs on, so a request that has a step with no target
// to run on is refused when it is made.
export class ProcessRunRequest<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // process to run
    public readonly process: Process<TSubject>;
    // what the process is run for; each step works out its command from it
    public readonly subject: TSubject;
    // the targets the run may use, among which each step selects its own
    public readonly targets: Target[];
    // the variables that a step gets on a target, with the secrets among them: worked out when the step is about to
    // run, so that a failure to resolve fails that step and is recorded in its trace, and a changed secret is used at
    // once
    public readonly resolveVariables: (target: Target) => ResolvedVariables;
    // runs with the same scope and target wait for each other
    public readonly lockScope: string;
    // who asked, such as cli or cron
    public readonly source: string;
    // id of the user who asked
    public readonly requestedBy: string;
    // name the user had when they asked
    public readonly requestedByName: string;
    // when the request was made
    public readonly requestedAt: string;
    // descriptive values copied into every run's trace
    public readonly labels: Record<string, string>;
    // what is checked when the run has had its turn and before its first step, such as whether what a deployment takes
    // is there; what it throws fails the run. It may ask other machines, since it runs where the steps do: after the
    // request was answered.
    public readonly beforeSteps: () => Promise<void>;
    // the id that the run is to have, which the caller chose so that what it records names the run before the run
    // exists; null for a new one
    public readonly runId: string | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: ProcessRunRequestInput<TSubject>) {
        const unselectedSteps: Step<TSubject>[] = input.process.stepsWithoutTargets(input.targets);

        if (unselectedSteps.length > 0) {
            const names: string = input.targets.map((target) => target.name).join(", ") || "there are none";

            throw new Error(
                `The step "${unselectedSteps[0]?.name}" of the process "${input.process.name}" selects none of the `
                + `targets: ${names}.`,
            );
        }

        this.process = input.process;
        this.subject = input.subject;
        this.targets = input.targets;
        this.resolveVariables = input.resolveVariables;
        this.lockScope = requiredStringModule.requiredString(input.lockScope, "lockScope");
        this.source = requiredStringModule.requiredString(input.source, "source");
        this.requestedBy = input.requestedBy;
        this.requestedByName = input.requestedByName;
        this.requestedAt = requiredStringModule.requiredString(input.requestedAt, "requestedAt");
        this.labels = input.labels;
        this.beforeSteps = input.beforeSteps ?? (async () => undefined);
        this.runId = input.runId ?? null;
    }
}
