import { PackageRepositoryRegistry } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryRegistry.ts";
import { filesOf } from "@quantgebra/yarddog-config/tests/support/FixtureFiles.ts";
import type { ShippedPlugins } from "./ShippedPlugins.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

// =====================================================================================================================
// the package repositories of the fixture configuration, which every fixture project takes its package from
export async function readFixturePackageRepositories(plugins: ShippedPlugins): Promise<PackageRepositoryRegistry> {
    return PackageRepositoryRegistry.read(
        plugins.packageRepositoryPlugins,
        await filesOf(pathsModule.CONFIG_FIXTURES_DIRECTORY, "package-repository"),
    );
}
