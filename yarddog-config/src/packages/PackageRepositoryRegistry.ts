import * as checkIdentitiesModule from "@quantgebra/workdog-config/utils/check-identities.js";
import type {
    IdentifiedEntry,
    IdentifiedItem,
    IdentityPartition,
} from "@quantgebra/workdog-config/utils/check-identities.js";
import { ConfigError } from "@quantgebra/workdog-config/utils/config-error.js";
import { ConfigSources } from "@quantgebra/workdog-config/loading/config-sources.js";
import * as entityReadmeModule from "@quantgebra/workdog-config/loading/entity-readme.js";
import * as inspectBrokenFileModule from "@quantgebra/workdog-config/utils/inspect-broken-file.js";
import type { BrokenFileSummary } from "@quantgebra/workdog-config/utils/inspect-broken-file.js";
import * as readJsonFileModule from "@quantgebra/workdog-config/utils/read-json-file.js";
import {
    PackageRepository,
    PackageRepositoryJsonSchema,
} from "./PackageRepository.js";
import type { PackageRepositoryJsonType } from "./PackageRepository.js";
import type {
    PackageRepositoryPlugin,
    PackageRepositoryPluginRegistry,
} from "./PackageRepositoryPlugin.js";

// =====================================================================================================================
// a package repository file that failed validation or conflicted with another, kept so the UI can show it as disabled
export type BrokenPackageRepository = {
    id: string | null;
    name: string;
    file: string;
    plugin: string | null;
    problem: string;
};

// =====================================================================================================================
// the valid package repositories alongside any broken definitions and their error messages
export type PackageRepositoryRegistryReading = {
    registry: PackageRepositoryRegistry;
    broken: BrokenPackageRepository[];
    problems: string[];
};

// =====================================================================================================================
// the package repositories that projects take their packages from, held in name order and looked up by name or by id
export class PackageRepositoryRegistry {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads the given package repository files into a registry. A failure names the file, and no two package
    // repositories may share an id or a name.
    public static async read(
        packageRepositoryPlugins: PackageRepositoryPluginRegistry,
        files: string[],
        rootOf: (file: string) => string | null = () => null,
    ): Promise<PackageRepositoryRegistry> {
        const packageRepositories: PackageRepository[] = [];
        const entries: IdentifiedEntry[] = [];

        for (const file of files) {
            const packageRepository: PackageRepository =
                await PackageRepositoryRegistry.readPackageRepository(packageRepositoryPlugins, file, rootOf(file));

            entries.push({
                id: packageRepository.id,
                name: packageRepository.name,
                source: file,
            });
            packageRepositories.push(packageRepository);
        }

        checkIdentitiesModule.checkIdentities("Package repository", entries);

        const result: PackageRepositoryRegistry = new PackageRepositoryRegistry(
            packageRepositories,
            new ConfigSources(entries),
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads every valid package repository file and isolates broken or colliding files
    public static async readAvailable(
        packageRepositoryPlugins: PackageRepositoryPluginRegistry,
        files: string[],
        rootOf: (file: string) => string | null = () => null,
    ): Promise<PackageRepositoryRegistryReading> {
        const candidates: IdentifiedItem<PackageRepository>[] = [];
        const broken: BrokenPackageRepository[] = [];
        const problems: string[] = [];

        for (const file of files) {
            try {
                const packageRepository: PackageRepository =
                    await PackageRepositoryRegistry.readPackageRepository(
                        packageRepositoryPlugins,
                        file,
                        rootOf(file),
                    );

                candidates.push({
                    item: packageRepository,
                    entry: {
                        id: packageRepository.id,
                        name: packageRepository.name,
                        source: file,
                    },
                });
            }
            catch (error) {
                const rawProblem: string = error instanceof Error ? error.message : String(error);
                const summary: BrokenFileSummary = await inspectBrokenFileModule.inspectBrokenFile(
                    file,
                    "package-repository",
                );

                problems.push(`package repositories: ${rawProblem}`);
                broken.push({
                    id: summary.id,
                    name: summary.name,
                    file,
                    plugin: summary.plugin,
                    problem: inspectBrokenFileModule.describeEntityProblem(file, error),
                });
            }
        }

        const partition: IdentityPartition<PackageRepository> = checkIdentitiesModule.partitionIdentities(
            "Package repository",
            candidates,
        );

        for (const conflictProblem of partition.problems) {
            problems.push(`package repositories: ${conflictProblem}`);
        }

        for (const conflict of partition.conflicts) {
            broken.push({
                id: conflict.item.id,
                name: conflict.item.name,
                file: conflict.entry.source,
                plugin: null,
                problem: conflict.problem,
            });
        }

        broken.sort((left, right) => left.name.localeCompare(right.name));

        const registry: PackageRepositoryRegistry = new PackageRepositoryRegistry(
            partition.valid.map((validItem) => validItem.item),
            new ConfigSources(partition.valid.map((validItem) => validItem.entry)),
        );
        const result: PackageRepositoryRegistryReading = {
            registry,
            broken,
            problems,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads a package repository file and creates the package repository through the package repository plugin that
    // the file names; a problem with the plugin or its configuration is reported with the name of the file
    private static async readPackageRepository(
        packageRepositoryPlugins: PackageRepositoryPluginRegistry,
        file: string,
        repositoryRootDirectory: string | null = null,
    ): Promise<PackageRepository> {
        let result: PackageRepository;
        const packageRepositoryJson: PackageRepositoryJsonType = await readJsonFileModule.readJsonFile(
            file,
            PackageRepositoryJsonSchema,
        );

        try {
            const plugin: PackageRepositoryPlugin<unknown> =
                packageRepositoryPlugins.get(packageRepositoryJson.plugin);

            result = plugin.createFromJson(packageRepositoryJson);
        }
        catch (error) {
            const reason: string = error instanceof Error ? error.message : String(error);

            throw new ConfigError("invalid", `${file}: ${reason}`);
        }

        result.readme = await entityReadmeModule.resolveEntityReadme(
            file,
            "package-repository",
            packageRepositoryJson.readme,
            repositoryRootDirectory,
        );

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // every package repository, sorted by name
    private readonly packageRepositories: PackageRepository[];
    // the files that the things were read from
    public readonly sources: ConfigSources;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(packageRepositories: PackageRepository[], sources: ConfigSources = new ConfigSources()) {
        this.packageRepositories = [...packageRepositories].sort((a, b) => a.name.localeCompare(b.name));
        this.sources = sources;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every package repository, sorted by name
    public all(): PackageRepository[] {
        return [...this.packageRepositories];
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasByName(packageRepositoryName: string): boolean {
        return this.packageRepositories.some((item) => item.name === packageRepositoryName);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasById(packageRepositoryId: string): boolean {
        return this.packageRepositories.some((item) => item.id === packageRepositoryId);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the package repository with the given name, which is how projects refer to a package repository; a name that no
    // package repository has fails, listing the package repositories there are
    public getByName(packageRepositoryName: string): PackageRepository {
        const result: PackageRepository | undefined =
            this.packageRepositories.find((item) => item.name === packageRepositoryName);

        if (result === undefined) {
            throw new ConfigError(
                "missing",
                `Unknown package repository "${packageRepositoryName}". `
                + `Known package repositories: ${this.describeNames()}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the package repository with the given id, which is how records refer to a package repository; an id that no
    // package repository has fails, listing the package repositories there are
    public getById(packageRepositoryId: string): PackageRepository {
        const result: PackageRepository | undefined =
            this.packageRepositories.find((item) => item.id === packageRepositoryId);

        if (result === undefined) {
            throw new ConfigError(
                "missing",
                `Unknown package repository id "${packageRepositoryId}". `
                + `Known package repositories: ${this.describeAll()}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the package repositories, for error messages about a name
    public describeNames(): string {
        return this.packageRepositories.map((item) => item.name).join(", ") || "none";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the package repositories as name (id), for error messages about an id
    public describeAll(): string {
        return this.packageRepositories.map((item) => `${item.name} (${item.id})`).join(", ") || "none";
    }
}
