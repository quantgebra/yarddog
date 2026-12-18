import { beforeAll, test } from "vitest";
import type { AutomationContext } from "@quantgebra/yarddog-config/automation/config/AutomationContext.ts";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import { filesOf } from "@quantgebra/yarddog-config/tests/support/FixtureFiles.ts";
import { ShippedPlugins } from "../../support/ShippedPlugins.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { TargetRegistry } from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const fixtures: string = pathsModule.FIXTURES_DIRECTORY;
const pluginsDirectory: string = pathsModule.PLUGINS_DIRECTORY;
let context: AutomationContext<unknown>;

beforeAll(async () => {
    const plugins: ShippedPlugins = await ShippedPlugins.load(pluginsDirectory);

    context = plugins.automationContext;
});

test("targets are read from every file", () => targetsAreReadFromEveryFile(context));
test("target files with problems are refused", () => targetFilesWithProblemsAreRefused(context));
test("targets are looked up by name and id", () => targetsAreLookedUpByName(context));

// =====================================================================================================================
async function registryOf(
    directory: string,
    context: AutomationContext<unknown>,
): Promise<TargetRegistry> {
    return TargetRegistry.read(context, await filesOf(directory, "target"));
}

// =====================================================================================================================
async function targetsAreReadFromEveryFile(
    context: AutomationContext<unknown>,
): Promise<void> {
    const registry: TargetRegistry = await registryOf(path.join(fixtures, "config", "targets"), context);
    const targets: Target[] = registry.all();
    const web: Target | undefined = targets.find((item) => item.name === "web-1");

    assert.deepEqual(targets.map((item) => item.name), ["db-1", "web-1", "win-1"]);
    assert.deepEqual(web?.tags, ["unix", "web"]);
    assert.equal(web?.resourceId(), "deploy@web-1.example");
}

// =====================================================================================================================
async function targetFilesWithProblemsAreRefused(
    context: AutomationContext<unknown>,
): Promise<void> {
    const readRegistry: (folder: string) => Promise<TargetRegistry> =
        (folder: string) => registryOf(path.join(fixtures, folder), context);

    await assert.rejects(
        readRegistry("targets-duplicate"),
        /Target name "same" is used by both .*a\.target\.json and .*b\.target\.json\./,
    );
    await assert.rejects(
        readRegistry("targets-duplicate-id"),
        /Target id a0000000-0000-4000-8000-000000000031 is used by both .*a\.target\.json and .*b\.target\.json\./,
    );
    await assert.rejects(
        readRegistry("targets-unknown-type"),
        new RegExp(
            "pigeon\\.target\\.json: Unknown target type \"pigeon\"\\. Known types: local, ssh\\.",
        ),
    );
    await assert.rejects(
        readRegistry("targets-bad-instance"),
        /ssh\.target\.json: Target "ssh-no-host" \(type ssh\): host: /,
    );
    await assert.rejects(readRegistry("does-not-exist"), /Directory not found: .*does-not-exist/);
}

// =====================================================================================================================
async function targetsAreLookedUpByName(
    context: AutomationContext<unknown>,
): Promise<void> {
    const registry: TargetRegistry = await registryOf(path.join(fixtures, "config", "targets"), context);
    const firstTargets: Target[] = registry.all();
    const secondTargets: Target[] = registry.all();

    assert.notEqual(firstTargets, secondTargets);
    assert.equal(firstTargets[0], secondTargets[0]);
    firstTargets.pop();
    assert.equal(registry.all().length, 3);
    assert.equal(registry.hasByName("web-1"), true);
    assert.equal(registry.hasByName("nope"), false);
    assert.equal(registry.getByName("web-1").name, "web-1");
    assert.equal(registry.hasById(fixtureIdsModule.WEB_TARGET_ID), true);
    assert.equal(registry.hasById(fixtureIdsModule.UNKNOWN_TARGET_ID), false);
    assert.equal(registry.getById(fixtureIdsModule.WEB_TARGET_ID).name, "web-1");
    assert.throws(() => registry.getByName("nope"), /Unknown target "nope"\. Known targets: db-1, web-1, win-1\./);
    assert.throws(
        () => registry.getById(fixtureIdsModule.UNKNOWN_TARGET_ID),
        new RegExp(`Unknown target id "${fixtureIdsModule.UNKNOWN_TARGET_ID}"\\. Known targets: db-1 `),
    );
}
