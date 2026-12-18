import * as fs from "node:fs";
import * as path from "node:path";
import * as z from "zod";
import { OciComposeStep } from "@quantgebra/yarddog-plugins/quantgebra/step/oci-compose/OciComposeStep.ts";
import type { Step, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import type { ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";

// =====================================================================================================================
// the package alias to deploy, the Compose file to upload, and the safe, stable Compose project name to deploy under
const OciComposeConfigSchema = z.strictObject({
    package: z.string().trim().min(1),
    composePath: z.string().trim().min(1),
    projectName: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/),
});

type OciComposeConfig = z.infer<typeof OciComposeConfigSchema>;

// =====================================================================================================================
// the "oci-compose" step: deploys a release's OCI image with Docker Compose
export class OciComposeStepPlugin extends StepPlugin<ReleaseSubject, OciComposeConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the step's instance configuration
    public readonly configSchema: z.ZodType<OciComposeConfig> = OciComposeConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected createStep(name: string, config: OciComposeConfig, owner: StepOwner): Step<ReleaseSubject> {
        // an absolute path stays as it is; a relative one is taken from the folder that holds the process file
        const composePath: string = path.resolve(path.dirname(owner.path), config.composePath);
        let isComposeFilePresent: boolean = false;

        if (fs.existsSync(composePath)) {
            isComposeFilePresent = fs.statSync(composePath).isFile();
        }

        if (!isComposeFilePresent) {
            throw new Error(`Step "${name}": Compose file not found: ${composePath}`);
        }

        return new OciComposeStep(name, owner, config.package, composePath, config.projectName);
    }
}
