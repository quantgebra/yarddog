import * as z from "zod";
import {
    MavenGetRepoArtifactsStep,
} from "@quantgebra/yarddog-plugins/quantgebra/step/maven-get-repo-artifacts/MavenGetRepoArtifactsStep.ts";
import type { ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import type { Step, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";

// =====================================================================================================================
// the logical package name whose deployment archive this step downloads
const GetRepoArtifactsConfigSchema = z.strictObject({
    package: z.string().trim().min(1),
});

type GetRepoArtifactsConfig = z.infer<typeof GetRepoArtifactsConfigSchema>;

// =====================================================================================================================
// the "maven-get-repo-artifacts" step: downloads and verifies a package from a Maven package repository
export class MavenGetRepoArtifactsStepPlugin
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
        return new MavenGetRepoArtifactsStep(name, owner, config.package);
    }
}
