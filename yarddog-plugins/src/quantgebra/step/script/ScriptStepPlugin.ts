import * as fs from "node:fs";
import * as path from "node:path";
import * as z from "zod";
import { ScriptStep } from "@quantgebra/yarddog-plugins/quantgebra/step/script/ScriptStep.ts";
import type { Step, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import { VariableNameJsonSchema } from "@quantgebra/yarddog-config/automation/config/Variables.ts";

// =====================================================================================================================
// the instance configuration of a script step: the script file to run, as a relative path inside the config repository
// resolved from the folder that holds the process file (scripts are always files, never inline JSON strings), plus
// optional non-secret literal environment parameters so a generic script can be shared across projects
const ScriptConfigSchema = z.strictObject({
    scriptPath: z.string().trim().min(1),
    env: z.record(VariableNameJsonSchema, z.string()).default({}),
});

type ScriptConfig = z.infer<typeof ScriptConfigSchema>;

// =====================================================================================================================
// the "script" step: runs the script file named by the step's scriptPath
export class ScriptStepPlugin<TSubject> extends StepPlugin<TSubject, ScriptConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the step's instance configuration
    public readonly configSchema: z.ZodType<ScriptConfig> = ScriptConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected createStep(name: string, config: ScriptConfig, owner: StepOwner): Step<TSubject> {
        const scriptPath: string = resolveConfinedScriptPath(name, config.scriptPath, owner);

        return new ScriptStep<TSubject>(name, owner, scriptPath, config.env);
    }
}

// =====================================================================================================================
// resolves scriptPath relative to the process file and ensures it stays inside the owning config repository root as a
// regular non-symlink file
function resolveConfinedScriptPath(name: string, configuredPath: string, owner: StepOwner): string {
    const isAbsolutePath: boolean = path.isAbsolute(configuredPath) || path.win32.isAbsolute(configuredPath);

    if (isAbsolutePath) {
        throw new Error(
            `Step "${name}": scriptPath must be a relative path inside the config repository, not "${configuredPath}".`,
        );
    }

    const processDirectory: string = path.dirname(owner.path);
    const result: string = path.resolve(processDirectory, configuredPath);
    const boundaryRoot: string = path.resolve(owner.rootDirectory ?? processDirectory);
    const relativeToBoundary: string = path.relative(boundaryRoot, result);
    const doesEscapePrefix: boolean = relativeToBoundary === "" || relativeToBoundary.startsWith("..");
    const isOutsideBoundary: boolean = doesEscapePrefix || path.isAbsolute(relativeToBoundary);

    if (isOutsideBoundary) {
        throw new Error(`Step "${name}": scriptPath "${configuredPath}" resolves outside the config repository.`);
    }

    let stat: fs.Stats;

    try {
        stat = fs.lstatSync(result);
    }
    catch (error) {
        const code: string | undefined = (error as NodeJS.ErrnoException).code;
        const isMissing: boolean = code === "ENOENT" || code === "ENOTDIR";

        if (isMissing) {
            throw new Error(`Step "${name}": script file not found: ${result}`);
        }

        throw error;
    }

    if (stat.isSymbolicLink()) {
        throw new Error(`Step "${name}": scriptPath "${configuredPath}" must not be a symbolic link.`);
    }

    if (!stat.isFile()) {
        throw new Error(`Step "${name}": script file not found: ${result}`);
    }

    const realBoundary: string = fs.realpathSync(boundaryRoot);
    const realCandidate: string = fs.realpathSync(result);
    const realRelative: string = path.relative(realBoundary, realCandidate);
    const doesRealEscapePrefix: boolean = realRelative === "" || realRelative.startsWith("..");
    const isRealOutsideBoundary: boolean = doesRealEscapePrefix || path.isAbsolute(realRelative);

    if (isRealOutsideBoundary) {
        throw new Error(`Step "${name}": scriptPath "${configuredPath}" resolves outside the config repository.`);
    }

    return result;
}
