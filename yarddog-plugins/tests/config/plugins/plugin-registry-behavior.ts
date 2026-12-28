import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as url from "node:url";
import { PluginRegistry } from "@quantgebra/workdog-config/loading/plugin-registry.js";
import { ShippedPlugins } from "../../support/ShippedPlugins.ts";
import { StepPlugin } from "@quantgebra/workdog-config/automation/step-plugin.js";
import { ExampleKindPlugin } from "@quantgebra/yarddog-plugins/tests/support/ExampleKindPlugin.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const fixturesDirectory: string = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "fixtures");

test("shipped plugins are loaded under their qualified names", shippedPluginsAreLoaded);
test("each registry reads only its own kind directory", eachRegistryReadsOnlyItsOwnKindDirectory);
test("duplicate type names fail the load", duplicateTypeNamesFailTheLoad);
test("a module that fails to import fails the load", aModuleThatFailsToImportFailsTheLoad);
test("a class of another kind is not registered", aClassOfAnotherKindIsNotRegistered);
test("directories of other kinds are ignored", directoriesOfOtherKindsAreIgnored);
test("names that cannot be part of a type name fail the load", namesThatCannotBePartOfATypeNameFailTheLoad);

// =====================================================================================================================
// the plugins of the second kind, which the folders of these tests call "target"
async function loadTargets(directory: string): Promise<PluginRegistry<ExampleKindPlugin>> {
    return PluginRegistry.load(directory, "target", ExampleKindPlugin);
}

// =====================================================================================================================
async function shippedPluginsAreLoaded(): Promise<void> {
    const plugins: ShippedPlugins = await ShippedPlugins.load(pathsModule.PLUGINS_DIRECTORY);

    assert.deepEqual(plugins.steps.pluginNames(), [
        "quantgebra.step.action.ActionStepPlugin",
        "quantgebra.step.directory-get-package.DirectoryGetPackageStepPlugin",
        "quantgebra.step.http.HttpStepPlugin",
        "quantgebra.step.maven-get-repo-artifacts.MavenGetRepoArtifactsStepPlugin",
        "quantgebra.step.nuget-get-repo-artifacts.NugetGetRepoArtifactsStepPlugin",
        "quantgebra.step.oci-compose.OciComposeStepPlugin",
        "quantgebra.step.run.RunStepPlugin",
        "quantgebra.step.script.ScriptStepPlugin",
    ]);
    assert.deepEqual(plugins.packageRepositoryPlugins.pluginNames(), [
        "quantgebra.package-repository.directory.DirectoryPackageRepositoryPlugin",
        "quantgebra.package-repository.maven.MavenPackageRepositoryPlugin",
        "quantgebra.package-repository.nuget.NugetPackageRepositoryPlugin",
        "quantgebra.package-repository.oci.OciPackageRepositoryPlugin",
    ]);
}

// =====================================================================================================================
async function eachRegistryReadsOnlyItsOwnKindDirectory(): Promise<void> {
    const directory: string = path.join(fixturesDirectory, "plugins-ok");
    const steps: PluginRegistry<StepPlugin<string, unknown>> = await PluginRegistry.load(directory, "step", StepPlugin);
    const targets: PluginRegistry<ExampleKindPlugin> = await loadTargets(directory);

    assert.equal(steps.kind, "step");
    assert.equal(targets.kind, "target");
    assert.deepEqual(steps.pluginNames(), ["acme.step.example.nested.ExampleStepPlugin"]);
    assert.deepEqual(targets.pluginNames(), ["acme.target.example.ExampleTargetPlugin"]);
}

// =====================================================================================================================
async function duplicateTypeNamesFailTheLoad(): Promise<void> {
    await assert.rejects(
        loadTargets(path.join(fixturesDirectory, "plugins-duplicate")),
        new RegExp(
            "Could not load plugin module acme[\\\\/]target[\\\\/]same[\\\\/]SecondFile\\.ts: "
            + "Two target plugins are named \"acme\\.target\\.same\\.DuplicateTargetPlugin\"\\.",
        ),
    );
}

// =====================================================================================================================
async function aModuleThatFailsToImportFailsTheLoad(): Promise<void> {
    await assert.rejects(
        loadTargets(path.join(fixturesDirectory, "plugins-broken")),
        /Could not load plugin module acme[\\/]target[\\/]broken.*BrokenModule\.ts: fixture module is broken/,
    );
}

// =====================================================================================================================
async function aClassOfAnotherKindIsNotRegistered(): Promise<void> {
    const targets: PluginRegistry<ExampleKindPlugin> = await loadTargets(
        path.join(fixturesDirectory, "plugins-misplaced"),
    );

    assert.deepEqual(targets.pluginNames(), []);
}

// =====================================================================================================================
async function directoriesOfOtherKindsAreIgnored(): Promise<void> {
    const targets: PluginRegistry<ExampleKindPlugin> = await loadTargets(
        path.join(fixturesDirectory, "plugins-unknown-kind"),
    );

    assert.deepEqual(targets.pluginNames(), []);
}

// =====================================================================================================================
async function namesThatCannotBePartOfATypeNameFailTheLoad(): Promise<void> {
    await assert.rejects(
        loadTargets(path.join(fixturesDirectory, "plugins-bad-directory")),
        /Could not load plugin module acme[\\/]target[\\/]not\.ok.*DottedFolderPlugin\.ts: "not\.ok" cannot be part/,
    );
    await assert.rejects(
        loadTargets(path.join(fixturesDirectory, "plugins-bad-export")),
        /Could not load plugin module acme[\\/]target[\\/]fine.*BadExportName\.ts: "Bad\.Name" cannot be part/,
    );
}
