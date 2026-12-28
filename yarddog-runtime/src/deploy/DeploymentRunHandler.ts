import type { EntityManager } from "@mikro-orm/core";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { DeploymentRequest } from "@quantgebra/yarddog-runtime/deploy/DeploymentRequest.ts";
import * as deploymentServiceModule from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import type {
    DeploymentRunJsonType,
    DeploymentService,
    LaunchedDeployment,
} from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import { DeploymentRunJsonSchema } from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import type { WorkItemRecord } from "@quantgebra/workdog-runtime/records/work-item-record.js";
import type { WorkItemHandler } from "@quantgebra/workdog-runtime/work/work-item-handler.js";

// =====================================================================================================================
// what carrying out a deployment made: the deployment, whose record says how it went
export type DeploymentRunResult = {
    deploymentId: string;
};

// =====================================================================================================================
// carries out the deployments that were asked for, for the worker, once none of the deployments of the same project to
// one of their targets goes on. Each is an entry point: the deployment is planned again from its record in one
// transaction, and its run goes on outside any, recording each thing that happens to it in a transaction of its own.
// The item ends when the deployment does; a deployment that fails fails its item too.
export class DeploymentRunHandler implements WorkItemHandler {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the kind of work that it does
    public readonly kind: string = deploymentServiceModule.DEPLOYMENT_RUN;
    // plans the deployments and starts their runs
    private readonly deploymentService: DeploymentService;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deploymentService: DeploymentService) {
        this.deploymentService = deploymentService;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // carries out the deployment of the item and waits for it to end
    public async perform(entityManager: EntityManager, item: WorkItemRecord): Promise<DeploymentRunResult> {
        const payload: DeploymentRunJsonType = DeploymentRunJsonSchema.parse(item.payload);
        const request: DeploymentRequest = await this.planned(entityManager, payload.deploymentId);
        const launchedDeployment: LaunchedDeployment = await this.deploymentService.launch(request);

        await launchedDeployment.completion;

        return { deploymentId: payload.deploymentId };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the request of the deployment, planned again in a transaction of its own; a deployment that can no longer be
    // carried out, such as one whose environment changed, is recorded as failed, with why, in another
    private async planned(entityManager: EntityManager, deploymentId: string): Promise<DeploymentRequest> {
        let result: DeploymentRequest;

        try {
            result = await entityManager.transactional(
                (inner: EntityManager) => this.deploymentService.planRun(inner, deploymentId),
            );
        }
        catch (error) {
            const endedAt: Date = new Date();

            await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
                (await DeploymentRecord.findById(inner, deploymentId))?.fail(error, endedAt);
            });

            throw error;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // fails, in the caller's transaction, the deployment that the item was carrying out when the server stopped
    public async interrupted(
        entityManager: EntityManager,
        item: WorkItemRecord,
        message: string,
        at: Date,
    ): Promise<void> {
        const payload: DeploymentRunJsonType = DeploymentRunJsonSchema.parse(item.payload);
        const deploymentId: string = payload.deploymentId;
        const deployment: DeploymentRecord | null = await DeploymentRecord.findById(entityManager, deploymentId);

        deployment?.fail(message, at);
    }
}
