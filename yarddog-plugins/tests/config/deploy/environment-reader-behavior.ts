import { beforeAll, test } from "vitest";
import type { AutomationContext } from "@quantgebra/yarddog-config/automation/config/AutomationContext.ts";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import { EnvironmentReader } from "@quantgebra/yarddog-config/deploy/config/EnvironmentReader.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import { filesOf } from "@quantgebra/yarddog-config/tests/support/FixtureFiles.ts";
import { ShippedPlugins } from "../../support/ShippedPlugins.ts";
import { TargetRegistry } from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const fixtures: string = pathsModule.FIXTURES_DIRECTORY;
const configFixtures: string = pathsModule.CONFIG_FIXTURES_DIRECTORY;
const pluginsDirectory: string = pathsModule.PLUGINS_DIRECTORY;
let context: AutomationContext<unknown>;
let targets: TargetRegistry;

beforeAll(async () => {
    const plugins: ShippedPlugins = await ShippedPlugins.load(pluginsDirectory);

    context = plugins.automationContext;
    targets = await TargetRegistry.read(
        context,
        await filesOf(configFixtures, "target"),
    );
});

test("environments are read in promotion order", () => environmentsAreReadInPromotionOrder(targets));
test("environment files with problems are refused", () => environmentFilesWithProblemsAreRefused(targets));

// =====================================================================================================================
async function environmentsAreReadInPromotionOrder(
    targets: TargetRegistry,
): Promise<void> {
    const environments: EnvironmentRegistry =
        await new EnvironmentReader().readFiles(
            await filesOf(configFixtures, "environment"),
            targets,
        );
    const prod: Environment = environments.getById(fixtureIdsModule.PROD_ENVIRONMENT_ID);
    const targetNames: (environmentId: string) => string[] = (environmentId: string) =>
        environments.getById(environmentId).targets.map((target) => target.name);

    assert.deepEqual(environments.all().map((item) => item.name), ["Canary", "Dev", "Prod"]);
    assert.equal(environments.hasById(fixtureIdsModule.UNKNOWN_ENVIRONMENT_ID), false);
    assert.deepEqual(prod.variables, { LEVEL: "warn", TOKEN: { secret: "fixture-token" } });
    assert.deepEqual(targetNames(fixtureIdsModule.DEV_ENVIRONMENT_ID), ["web-1", "win-1"]);
    assert.deepEqual(targetNames(fixtureIdsModule.CANARY_ENVIRONMENT_ID), []);
    assert.deepEqual(targetNames(fixtureIdsModule.PROD_ENVIRONMENT_ID), ["web-1", "db-1"]);
}

// =====================================================================================================================
async function environmentFilesWithProblemsAreRefused(
    targets: TargetRegistry,
): Promise<void> {
    const readRegistry: (folder: string) => Promise<EnvironmentRegistry> =
        async (folder: string) => new EnvironmentReader().readFiles(
            await filesOf(path.join(fixtures, folder), "environment"),
            targets,
        );

    await assert.rejects(
        readRegistry("environments-duplicate-id"),
        /Environment id e0000000-0000-4000-8000-000000000001 is used by both .*a\.environment\.json and .*b\.env/,
    );
    await assert.rejects(readRegistry("does-not-exist"), /Directory not found: .*does-not-exist/);
    await assert.rejects(
        readRegistry("environments-unknown-target"),
        /dev\.environment\.json: environment "Dev" lists unknown target "lost"\. Known targets: db-1, web-1, win-1\./,
    );
}
