import * as z from "zod";
import {
    DirectoryGetPackageStep,
} from "@quantgebra/yarddog-plugins/quantgebra/step/directory-get-package/DirectoryGetPackageStep.ts";
import type { ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import type { Step, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";

// =====================================================================================================================
// the step is configured with the logical name that the project gives the package to fetch: the release has a version
// of it and the package repository has the folder of that version
const DirectoryGetPackageConfigSchema = z.strictObject({
    package: z.string().trim().min(1),
});

type DirectoryGetPackageConfig = z.infer<typeof DirectoryGetPackageConfigSchema>;

// =====================================================================================================================
// the "directory-get-package" step: puts a package of the release from its directory package repository on the target
export class DirectoryGetPackageStepPlugin extends StepPlugin<ReleaseSubject, DirectoryGetPackageConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the step's instance configuration
    public readonly configSchema: z.ZodType<DirectoryGetPackageConfig> = DirectoryGetPackageConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected createStep(
        name: string,
        config: DirectoryGetPackageConfig,
        owner: StepOwner,
    ): Step<ReleaseSubject> {
        return new DirectoryGetPackageStep(name, owner, config.package);
    }
}
