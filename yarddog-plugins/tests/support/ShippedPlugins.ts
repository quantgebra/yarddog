import type { AutomationContext } from "@quantgebra/workdog-config/automation/automation-context.js";
import type { StepPluginRegistry } from "@quantgebra/workdog-config/automation/step-plugin.js";
import { PluginRegistry } from "@quantgebra/workdog-config/core/plugin-registry.js";
import { Configuration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import { PackageRepositoryPlugin } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import type {
    PackageRepositoryPluginRegistry,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";

// =====================================================================================================================
// the plugins of every kind found under a plugins directory alongside WorkDog's built-in step plugins and target types
export class ShippedPlugins<TSubject = unknown> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    public static async load<TSubject = unknown>(pluginsDirectory: string): Promise<ShippedPlugins<TSubject>> {
        const context: AutomationContext<TSubject> =
            await Configuration.loadAutomationContext<TSubject>(pluginsDirectory);
        const packageRepositoryPlugins: PackageRepositoryPluginRegistry =
            await PluginRegistry.load(pluginsDirectory, "package-repository", PackageRepositoryPlugin);
        const result: ShippedPlugins<TSubject> = new ShippedPlugins<TSubject>(context, packageRepositoryPlugins);

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // step plugins, whose steps run for a release
    public readonly steps: StepPluginRegistry<TSubject>;
    // package repository plugins
    public readonly packageRepositoryPlugins: PackageRepositoryPluginRegistry;
    // the step plugins and the types of target as the context that configuration is read with
    public readonly automationContext: AutomationContext<TSubject>;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        automationContext: AutomationContext<TSubject>,
        packageRepositoryPlugins: PackageRepositoryPluginRegistry,
    ) {
        this.steps = automationContext.stepPluginRegistry;
        this.packageRepositoryPlugins = packageRepositoryPlugins;
        this.automationContext = automationContext;
    }
}
