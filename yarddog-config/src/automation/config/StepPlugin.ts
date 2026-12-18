import * as z from "zod";
import * as parseConfigModule from "@quantgebra/yarddog-config/utils/parseConfig.ts";
import type { PluginRegistry } from "@quantgebra/yarddog-config/plugins/PluginRegistry.ts";
import { TargetFilter } from "@quantgebra/yarddog-config/automation/config/TargetFilter.ts";
import type { Step, StepJsonType, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";

// the registry of step plugins; steps run for a subject, such as a release
export type StepPluginRegistry<TSubject> = PluginRegistry<StepPlugin<TSubject, unknown>>;

// =====================================================================================================================
// base class for a plugin that contributes one kind of step: extend it to add a kind of step to a process file
export abstract class StepPlugin<TSubject, TConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the step's "instance" configuration
    public abstract readonly configSchema: z.ZodType<TConfig>;

    // -----------------------------------------------------------------------------------------------------------------
    protected abstract createStep(
        name: string,
        config: TConfig,
        owner: StepOwner,
    ): Step<TSubject>;

    // -----------------------------------------------------------------------------------------------------------------
    // validates the step's instance configuration against the schema, then creates the step from it; the owner is
    // the process the step is being read for, whose path is the process file the step was read from
    public createStepFromJson(
        stepJson: StepJsonType,
        owner: StepOwner,
    ): Step<TSubject> {
        const config: TConfig = parseConfigModule.parseConfig(
            this.configSchema,
            stepJson.instance ?? {},
            `Step "${stepJson.name}" (plugin ${stepJson.plugin})`,
        );

        const result: Step<TSubject> = this.createStep(stepJson.name, config, owner);

        result.targetFilter = new TargetFilter(stepJson.targets);

        return result;
    }
}
