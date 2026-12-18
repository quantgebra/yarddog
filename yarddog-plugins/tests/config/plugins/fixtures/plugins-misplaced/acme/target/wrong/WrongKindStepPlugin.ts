import * as z from "zod";
import type { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";

// =====================================================================================================================
// a step plugin placed in a target directory, which the loader must refuse
export class WrongKindStepPlugin extends StepPlugin<string, Record<string, never>> {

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
        throw new Error("wrong kind is not meant to be created");
    }
}
