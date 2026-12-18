import * as fs from "node:fs";
import * as path from "node:path";
import * as z from "zod";
import { OciComposeStep } from "@quantgebra/yarddog-plugins/quantgebra/step/oci-compose/OciComposeStep.ts";
import type { Step, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import type { ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";

// =====================================================================================================================
// the package alias to deploy, the Compose file to upload (relative inside the config repository), and the safe, stable
// Compose project name to deploy under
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
        const composePath: string = resolveConfinedComposePath(name, config.composePath, owner);

        return new OciComposeStep(name, owner, config.package, composePath, config.projectName);
    }
}

// =====================================================================================================================
// resolves composePath relative to the process file and ensures it stays inside the owning config repository root as a
// regular non-symlink file
function resolveConfinedComposePath(name: string, configuredPath: string, owner: StepOwner): string {
    const isAbsolutePath: boolean = path.isAbsolute(configuredPath) || path.win32.isAbsolute(configuredPath);

    if (isAbsolutePath) {
        throw new Error(
            `Step "${name}": composePath must be a relative path inside the config repository, not "${configuredPath}".`,
        );
    }

    const processDirectory: string = path.dirname(owner.path);
    const result: string = path.resolve(processDirectory, configuredPath);
    const boundaryRoot: string = path.resolve(owner.rootDirectory ?? processDirectory);
    const relativeToBoundary: string = path.relative(boundaryRoot, result);
    const doesEscapePrefix: boolean = relativeToBoundary === "" || relativeToBoundary.startsWith("..");
    const isOutsideBoundary: boolean = doesEscapePrefix || path.isAbsolute(relativeToBoundary);

    if (isOutsideBoundary) {
        throw new Error(`Step "${name}": composePath "${configuredPath}" resolves outside the config repository.`);
    }

    let stat: fs.Stats;

    try {
        stat = fs.lstatSync(result);
    }
    catch (error) {
        const code: string | undefined = (error as NodeJS.ErrnoException).code;
        const isMissing: boolean = code === "ENOENT" || code === "ENOTDIR";

        if (isMissing) {
            throw new Error(`Step "${name}": Compose file not found: ${result}`);
        }

        throw error;
    }

    if (stat.isSymbolicLink()) {
        throw new Error(`Step "${name}": composePath "${configuredPath}" must not be a symbolic link.`);
    }

    if (!stat.isFile()) {
        throw new Error(`Step "${name}": Compose file not found: ${result}`);
    }

    const realBoundary: string = fs.realpathSync(boundaryRoot);
    const realCandidate: string = fs.realpathSync(result);
    const realRelative: string = path.relative(realBoundary, realCandidate);
    const doesRealEscapePrefix: boolean = realRelative === "" || realRelative.startsWith("..");
    const isRealOutsideBoundary: boolean = doesRealEscapePrefix || path.isAbsolute(realRelative);

    if (isRealOutsideBoundary) {
        throw new Error(`Step "${name}": composePath "${configuredPath}" resolves outside the config repository.`);
    }

    return result;
}
