import * as z from "zod";
import {
    MobulaGetRepoArtifactsStep,
} from "@quantgebra/yarddog-plugins/quantgebra/step/mobula-get-repo-artifacts/MobulaGetRepoArtifactsStep.ts";
import type { ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import type { Step, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";

// =====================================================================================================================
// the step is configured with the logical name that the project gives the package to download: the release has a
// version of it and the package repository supplies the rest
const GetRepoArtifactsConfigSchema = z.strictObject({
    package: z.string().trim().min(1),
});

type GetRepoArtifactsConfig = z.infer<typeof GetRepoArtifactsConfigSchema>;

// =====================================================================================================================
// the "mobula-get-repo-artifacts" step: downloads a package of the release from its Mobula package repository
export class MobulaGetRepoArtifactsStepPlugin
    extends StepPlugin<ReleaseSubject, GetRepoArtifactsConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the step's instance configuration
    public readonly configSchema: z.ZodType<GetRepoArtifactsConfig> = GetRepoArtifactsConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected createStep(
        name: string,
        config: GetRepoArtifactsConfig,
        owner: StepOwner,
    ): Step<ReleaseSubject> {
        return new MobulaGetRepoArtifactsStep(name, owner, config.package);
    }
}
