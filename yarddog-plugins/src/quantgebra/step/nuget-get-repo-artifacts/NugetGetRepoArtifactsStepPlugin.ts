import * as z from "zod";
import {
    NugetGetRepoArtifactsStep,
} from "@quantgebra/yarddog-plugins/quantgebra/step/nuget-get-repo-artifacts/NugetGetRepoArtifactsStep.ts";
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
// the "nuget-get-repo-artifacts" step: downloads and extracts a package of the release from its NuGet repository
export class NugetGetRepoArtifactsStepPlugin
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
        const result: NugetGetRepoArtifactsStep = new NugetGetRepoArtifactsStep(name, owner, config.package);

        return result;
    }
}
