import { AutomationContext } from "@quantgebra/yarddog-config/automation/config/AutomationContext.ts";
import { PackageRepositoryPlugin } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import type {
    PackageRepositoryPluginRegistry,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import { PluginRegistry } from "@quantgebra/yarddog-config/plugins/PluginRegistry.ts";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import type { StepPluginRegistry } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import { TargetTypes } from "@quantgebra/yarddog-config/automation/config/TargetTypes.ts";

// =====================================================================================================================
// the plugins of every kind found under a plugins directory, each kind in a registry of its own, for tests that read
// configuration without starting a server. TSubject is what the steps are run for: a release, in tests of the server.
export class ShippedPlugins<TSubject = unknown> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public static async load<TSubject = unknown>(pluginsDirectory: string): Promise<ShippedPlugins<TSubject>> {
        const steps: StepPluginRegistry<TSubject> = await PluginRegistry.load(pluginsDirectory, "step", StepPlugin);
        const packageRepositoryPlugins: PackageRepositoryPluginRegistry =
            await PluginRegistry.load(pluginsDirectory, "package-repository", PackageRepositoryPlugin);

        return new ShippedPlugins<TSubject>(steps, packageRepositoryPlugins);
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
        steps: StepPluginRegistry<TSubject>,
        packageRepositoryPlugins: PackageRepositoryPluginRegistry,
    ) {
        this.steps = steps;
        this.packageRepositoryPlugins = packageRepositoryPlugins;
        this.automationContext = new AutomationContext(steps, TargetTypes.builtIn());
    }
}
