import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import type { Dirent, Stats } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as url from "node:url";
import * as requiredStringModule from "@quantgebra/yarddog-config/utils/requiredString.ts";

// a part of a plugin name: letters, digits, _ and -, never a dot
const PLAIN_NAME_REGEXP: RegExp = /^[A-Za-z0-9_-]+$/;

// =====================================================================================================================
// the plugins of one kind, found by the plugin name that config files use to select them. The name of a plugin is
// its fully qualified class name, <publisher>.<kind>.<plugin folders>.<class>, so two plugins cannot share one.
//
// PluginRegistry.load fills a registry from a plugins directory. The layout is <vendor>/<kind directory>/<plugin>/, and
// only the kind directory it is given is read: the other kinds belong to the registries of those kinds. Every class
// exported by a module file inside a plugin directory that extends the plugin base class is instantiated and
// registered under its fully qualified name: the vendor, the kind directory, the plugin directories down to the module
// file, and the name the class is exported under, joined with dots (quantgebra.step.script.ScriptStepPlugin). The name
// comes from where the class is, so it cannot be mistyped, and two plugins can only share one by sitting at the same
// place with the same name.
export class PluginRegistry<TPlugin> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // a registry of the plugins of one kind found under a plugins directory. The registry is named after the kind
    // directory, and holds the exported classes that extend the plugin class.
    public static async load<TPlugin>(
        pluginsDirectory: string,
        kindDirectory: string,
        pluginClass: { prototype: TPlugin },
    ): Promise<PluginRegistry<TPlugin>> {
        const result: PluginRegistry<TPlugin> = new PluginRegistry(kindDirectory);

        for (const vendor of await PluginRegistry.subdirectories(pluginsDirectory)) {
            const vendorDirectory: string = path.join(pluginsDirectory, vendor);
            const kindPath: string = path.join(vendorDirectory, kindDirectory);
            const hasKindDirectory: boolean =
                (await PluginRegistry.subdirectories(vendorDirectory)).includes(kindDirectory);

            if (hasKindDirectory) {
                for (const plugin of await PluginRegistry.subdirectories(kindPath)) {
                    for (const file of await PluginRegistry.moduleFiles(path.join(kindPath, plugin))) {
                        await result.loadModule(pluginsDirectory, pluginClass, file);
                    }
                }
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // names of the subdirectories of a directory, in a stable order; files are ignored
    private static async subdirectories(directory: string): Promise<string[]> {
        const entries: Dirent[] = await fs.readdir(directory, { withFileTypes: true });

        return entries
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
            .sort();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // module files of one plugin directory, including those in its subdirectories
    private static async moduleFiles(directory: string): Promise<string[]> {
        const result: string[] = [];
        const entries: string[] = (await fs.readdir(directory)).sort();

        for (const entry of entries) {
            const entryPath: string = path.join(directory, entry);
            const stats: Stats = await fs.stat(entryPath);

            if (stats.isDirectory()) {
                if (entry !== "node_modules") {
                    result.push(...await PluginRegistry.moduleFiles(entryPath));
                }
            }
            else if (isModuleFile(entry)) {
                result.push(entryPath);
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the dotted name of a class exported by a module file: the directories between the plugins directory and the file,
    // then the name the class is exported under. Each part must be a plain name, so that a dot always separates parts.
    private static pluginNameOf(pluginsDirectory: string, file: string, exportName: string): string {
        const directories: string[] = path.relative(pluginsDirectory, path.dirname(file)).split(path.sep);
        const parts: string[] = [...directories, exportName];
        const invalidPart: string | undefined = parts.find((part) => !PLAIN_NAME_REGEXP.test(part));

        if (invalidPart !== undefined) {
            throw new ConfigError(
                "invalid",
                `"${invalidPart}" cannot be part of a plugin name: use only letters, digits, _ and - in plugin `
                + "folder names and in the names that classes are exported under.",
            );
        }

        return parts.join(".");
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // what the registry holds, such as "step"; used in messages
    public readonly kind: string;
    // registered plugins by plugin name
    private readonly plugins: Map<string, TPlugin> = new Map();
    // plugin classes already registered, so a class exported from two files is registered once
    private readonly registeredClasses: Set<unknown> = new Set();

    // -----------------------------------------------------------------------------------------------------------------
    constructor(kind: string) {
        this.kind = kind;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // registers a plugin under its plugin name
    public register(pluginNameValue: string, plugin: TPlugin): void {
        const pluginName: string = requiredStringModule.requiredString(pluginNameValue, `${this.kind} plugin name`);

        if (this.plugins.has(pluginName)) {
            throw new ConfigError("conflict", `Two ${this.kind} plugins are named "${pluginName}".`);
        }

        this.plugins.set(pluginName, plugin);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public get(pluginName: string): TPlugin {
        const result: TPlugin | undefined = this.plugins.get(pluginName);

        if (!result) {
            const knownPluginNames: string = this.pluginNames().join(", ") || "none";

            throw new ConfigError(
                "missing",
                `Unknown ${this.kind} plugin "${pluginName}". Registered plugins: ${knownPluginNames}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public pluginNames(): string[] {
        return [...this.plugins.keys()].sort();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // registers an exported value when it is a plugin class; anything else a plugin module exports is ignored
    private registerExport(pluginClass: { prototype: TPlugin }, exported: unknown, pluginName: string): void {
        if (typeof exported === "function") {
            const isPluginClass: boolean = exported.prototype instanceof (pluginClass as Function);
            const isAlreadyRegistered: boolean = this.registeredClasses.has(exported);

            if (isPluginClass && !isAlreadyRegistered) {
                this.register(pluginName, Reflect.construct(exported, []));
                this.registeredClasses.add(exported);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // imports one module file and registers the plugin classes it exports; a problem names the module
    private async loadModule(
        pluginsDirectory: string,
        pluginClass: { prototype: TPlugin },
        file: string,
    ): Promise<void> {
        const source: string = path.relative(pluginsDirectory, file);

        try {
            const moduleExports: Record<string, unknown> = await import(url.pathToFileURL(file).href);

            for (const [exportName, exported] of Object.entries(moduleExports)) {
                const pluginName: string = PluginRegistry.pluginNameOf(pluginsDirectory, file, exportName);

                this.registerExport(pluginClass, exported, pluginName);
            }
        }
        catch (error) {
            const reason: string = error instanceof Error ? error.message : String(error);

            throw new ConfigError("load", `Could not load plugin module ${source}: ${reason}`);
        }
    }
}

// =====================================================================================================================
// ts and js modules are loaded; type declaration files and test files are not
function isModuleFile(fileName: string): boolean {
    const isScript: boolean = fileName.endsWith(".ts") || fileName.endsWith(".js");
    const isDeclaration: boolean = fileName.endsWith(".d.ts");
    const isTest: boolean = fileName.includes(".test.");
    const isExcluded: boolean = isDeclaration || isTest;
    const result: boolean = isScript && !isExcluded;

    return result;
}
