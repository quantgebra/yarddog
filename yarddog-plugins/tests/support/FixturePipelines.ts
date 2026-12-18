import { EnvironmentReader } from "@quantgebra/yarddog-config/deploy/config/EnvironmentReader.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import { PipelineRegistry } from "@quantgebra/yarddog-config/deploy/config/PipelineRegistry.ts";
import { TargetRegistry } from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";
import { filesOf } from "@quantgebra/yarddog-config/tests/support/FixtureFiles.ts";
import type { ShippedPlugins } from "./ShippedPlugins.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

// =====================================================================================================================
// the environments of the fixture configuration, with the targets that they list
export async function readFixtureEnvironments(plugins: ShippedPlugins): Promise<EnvironmentRegistry> {
    const targets: TargetRegistry = await TargetRegistry.read(
        plugins.automationContext,
        await filesOf(pathsModule.CONFIG_FIXTURES_DIRECTORY, "target"),
    );

    return new EnvironmentReader().readFiles(
        await filesOf(pathsModule.CONFIG_FIXTURES_DIRECTORY, "environment"),
        targets,
    );
}

// =====================================================================================================================
// the pipelines of the fixture configuration, which every fixture project names one of
export async function readFixturePipelines(): Promise<PipelineRegistry> {
    return PipelineRegistry.read(await filesOf(pathsModule.CONFIG_FIXTURES_DIRECTORY, "pipeline"));
}
