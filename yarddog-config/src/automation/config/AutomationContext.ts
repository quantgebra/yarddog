import { PluginRegistry } from "@quantgebra/yarddog-config/plugins/PluginRegistry.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import type { StepPluginRegistry } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import { TargetTypes } from "@quantgebra/yarddog-config/automation/config/TargetTypes.ts";

// =====================================================================================================================
// what the automation configuration is read with: the step plugins that process files may name, and the types of
// target that target files may name. TSubject is what the steps of a process are run for. Each configuration class
// reads itself from a file using the context, and the context grows as more kinds of configuration are read through it.
export class AutomationContext<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // loads the step plugins found under a plugins directory, and has the types of target that the program has
    public static async load<TSubject>(pluginsDirectory: string): Promise<AutomationContext<TSubject>> {
        const stepPluginsRegistry: StepPluginRegistry<TSubject> =
            await PluginRegistry.load(pluginsDirectory, "step", StepPlugin);

        return new AutomationContext(stepPluginsRegistry, TargetTypes.builtIn());
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the step plugins that a process file may name
    public readonly stepPluginRegistry: StepPluginRegistry<TSubject>;
    // the types of target that a target file may name
    public readonly targetTypes: TargetTypes;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        stepPluginRegistry: StepPluginRegistry<TSubject>,
        targetTypes: TargetTypes,
    ) {
        this.stepPluginRegistry = stepPluginRegistry;
        this.targetTypes = targetTypes;
    }
}
