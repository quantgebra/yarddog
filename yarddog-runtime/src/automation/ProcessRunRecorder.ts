import type { EntityManager } from "@mikro-orm/core";
import { ProcessRun } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import { StepRun } from "@quantgebra/yarddog-runtime/automation/StepRun.ts";

// =====================================================================================================================
// where the runner reports what happens to a run that it follows in memory: the recorder makes the record of the run
// and of each step, and changes them as the live ones change, each in a transaction of its own and with the same times,
// so the runner does no database work of its own
export class ProcessRunRecorder {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the record of the run, which the recorder made when the run was queued
    private static async storedRun(entityManager: EntityManager, run: ProcessRun): Promise<ProcessRun> {
        const result: ProcessRun | null = await ProcessRun.findById(entityManager, run.runId);

        if (result === null) {
            throw new Error(`The run ${run.runId} has no record.`);
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the database that runs are recorded in, in which each change is one transaction
    private readonly entityManager: EntityManager;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(entityManager: EntityManager) {
        this.entityManager = entityManager;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the record of a run that waits its turn
    public async queued(run: ProcessRun): Promise<void> {
        await this.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
            ProcessRun.create(
                entityManager,
                {
                    runId: run.runId,
                    startedAt: run.startedAt,
                    process: run.process,
                    source: run.source,
                    requestedBy: run.requestedBy,
                    requestedByName: run.requestedByName,
                    requestedAt: run.requestedAt,
                    labels: run.labels,
                    logDirectory: run.logDirectory,
                },
            );
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // records that the run has had its turn and is going on
    public async started(run: ProcessRun): Promise<void> {
        await this.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
            const storedProcessRun: ProcessRun = await ProcessRunRecorder.storedRun(entityManager, run);

            storedProcessRun.start(run.startedAt);
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the record of a step that has started
    public async stepStarted(stepRun: StepRun): Promise<void> {
        await this.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
            StepRun.create(
                entityManager,
                {
                    id: stepRun.id,
                    runId: stepRun.runId,
                    stepId: stepRun.stepId,
                    stepIndex: stepRun.stepIndex,
                    stepName: stepRun.stepName,
                    target: stepRun.target,
                    logWriter: stepRun.logWriter,
                    startedAt: stepRun.startedAt,
                },
            );
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // records how a step ended, as the live step did
    public async stepEnded(stepRun: StepRun): Promise<void> {
        await this.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
            const storedStepRun: StepRun | null = await StepRun.findById(entityManager, stepRun.id);
            const endedAt: Date = stepRun.endedAt ?? new Date();

            if (storedStepRun === null) {
                throw new Error(`The step ${stepRun.stepId} of the run ${stepRun.runId} has no record.`);
            }

            if (stepRun.status === "success") {
                storedStepRun.succeed(endedAt);
            }
            else {
                storedStepRun.fail(stepRun.errorMessage ?? "", endedAt);
            }
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // records how the run ended, as the live run did
    public async ended(run: ProcessRun): Promise<void> {
        await this.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
            const storedProcessRun: ProcessRun = await ProcessRunRecorder.storedRun(entityManager, run);
            const endedAt: Date = run.endedAt ?? new Date();

            if (run.status === "success") {
                storedProcessRun.succeed(endedAt);
            }
            else {
                storedProcessRun.fail(run.errorMessage ?? "", endedAt);
            }
        });
    }
}
