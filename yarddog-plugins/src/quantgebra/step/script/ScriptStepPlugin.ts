import * as fs from "node:fs";
import * as path from "node:path";
import * as z from "zod";
import { ScriptStep } from "@quantgebra/yarddog-plugins/quantgebra/step/script/ScriptStep.ts";
import type { Step, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";

// =====================================================================================================================
// the instance configuration of a script step: the script file to run, as an absolute path or as a path relative to
// the folder that holds the process file (scripts are always files: a JSON string cannot hold a multi-line script)
const ScriptConfigSchema = z.strictObject({
    scriptPath: z.string().trim().min(1),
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
        // an absolute path stays as it is; a relative one is taken from the folder that holds the process file
        const scriptPath: string = path.resolve(path.dirname(owner.path), config.scriptPath);

        // a typo in the path would otherwise only show up halfway through a deployment
        if (!fs.existsSync(scriptPath)) {
            throw new Error(`Step "${name}": script file not found: ${scriptPath}`);
        }

        return new ScriptStep<TSubject>(name, owner, scriptPath);
    }
}
