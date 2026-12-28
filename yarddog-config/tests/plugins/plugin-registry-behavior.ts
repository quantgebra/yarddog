import { test } from "vitest";
import * as assert from "node:assert/strict";
import { PluginRegistry } from "@quantgebra/workdog-config/loading/plugin-registry.js";

type Widget = { readonly label: string };

test("the registry finds registered plugins", registryFindsRegisteredPlugins);
test("the registry rejects duplicates and unknown types", registryRejectsDuplicatesAndUnknownTypes);

// =====================================================================================================================
function registryFindsRegisteredPlugins(): void {
    const registry: PluginRegistry<Widget> = new PluginRegistry("widget");
    const secondWidget: Widget = { label: "second" };

    registry.register("a", { label: "first" });
    registry.register("b", secondWidget);

    assert.equal(registry.get("b"), secondWidget);
    assert.deepEqual(registry.pluginNames(), ["a", "b"]);
}

// =====================================================================================================================
function registryRejectsDuplicatesAndUnknownTypes(): void {
    const registry: PluginRegistry<Widget> = new PluginRegistry("widget");

    registry.register("a", { label: "first" });

    assert.throws(() => registry.register("a", { label: "again" }), /Two widget plugins are named "a"\./);
    assert.throws(() => registry.register("  ", { label: "blank" }), /plugin name is required/);
    assert.throws(() => registry.get("missing"), /Unknown widget plugin "missing"\. Registered plugins: a\./);
}
