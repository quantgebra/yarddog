import * as z from "zod";
import type { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";

// =====================================================================================================================
// a step plugin in a subfolder of a plugin folder; the loader finds modules in subfolders too
export class ExampleStepPlugin extends StepPlugin<string, Record<string, never>> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the step's instance configuration
    public readonly configSchema: z.ZodType<Record<string, never>> = z.strictObject({});

    // -----------------------------------------------------------------------------------------------------------------
    protected createStep(): Step<string> {
        throw new Error("example step is not meant to be created");
    }
}
