import { ProcessRegistry } from "@quantgebra/yarddog-config/automation/config/ProcessRegistry.ts";
import { filesOf } from "@quantgebra/yarddog-config/tests/support/FixtureFiles.ts";
import type { ShippedPlugins } from "./ShippedPlugins.ts";

// =====================================================================================================================
// the processes defined in a folder of fixtures, which the projects there name
export async function readFixtureProcesses<TSubject>(
    plugins: ShippedPlugins<TSubject>,
    directory: string,
): Promise<ProcessRegistry<TSubject>> {
    return ProcessRegistry.read(plugins.automationContext, await filesOf(directory, "process"));
}
