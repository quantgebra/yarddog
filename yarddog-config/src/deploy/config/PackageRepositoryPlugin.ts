import * as z from "zod";
import * as parseConfigModule from "@quantgebra/yarddog-config/utils/parseConfig.ts";
import type { PluginRegistry } from "@quantgebra/yarddog-config/plugins/PluginRegistry.ts";
import type {
    PackageRepository,
    PackageRepositoryJsonType,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// the registry of package repository plugins
export type PackageRepositoryPluginRegistry =
    PluginRegistry<PackageRepositoryPlugin<unknown>>;

// =====================================================================================================================
// base class for a plugin that contributes one kind of package repository: extend it to add a place packages live
export abstract class PackageRepositoryPlugin<TConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the repository's "instance" configuration
    public abstract readonly configSchema: z.ZodType<TConfig>;

    // -----------------------------------------------------------------------------------------------------------------
    protected abstract create(packageRepositoryJson: PackageRepositoryJsonType, config: TConfig): PackageRepository;

    // -----------------------------------------------------------------------------------------------------------------
    // validates the package repository's instance configuration against the schema, then creates the package
    // repository from it
    public createFromJson(packageRepositoryJson: PackageRepositoryJsonType): PackageRepository {
        const config: TConfig = parseConfigModule.parseConfig(
            this.configSchema,
            packageRepositoryJson.instance ?? {},
            `Package repository "${packageRepositoryJson.name}" (plugin ${packageRepositoryJson.plugin})`,
        );

        return this.create(packageRepositoryJson, config);
    }
}
