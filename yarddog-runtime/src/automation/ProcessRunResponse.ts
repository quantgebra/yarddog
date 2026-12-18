import * as events from "node:events";
import type { ProcessRun } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import type { StepRun } from "@quantgebra/yarddog-runtime/automation/StepRun.ts";

// =====================================================================================================================
// what the caller of a process run request holds: the run, and a barrier that settles when it ends
export class ProcessRunResponse extends events.EventEmitter {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the run the request became, which the runner goes on updating
    public readonly processRun: ProcessRun;
    // settles when the run settles
    private barrier: Promise<void> = Promise.resolve();

    // -----------------------------------------------------------------------------------------------------------------
    constructor(processRun: ProcessRun) {
        super();
        this.processRun = processRun;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tells whoever listens that the process run has changed
    public processUpdated(processRun: ProcessRun): void {
        this.emit("processUpdated", processRun);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tells whoever listens that a step run has changed
    public stepUpdated(stepRun: StepRun): void {
        this.emit("stepUpdated", stepRun);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public setBarrier(barrier: Promise<void>): void {
        this.barrier = barrier;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // waits for the run to end, and throws the error it failed with
    public async waitForCompletion(): Promise<void> {
        await this.barrier;
    }
}
