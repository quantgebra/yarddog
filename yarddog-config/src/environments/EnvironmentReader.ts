import * as checkIdentitiesModule from "@quantgebra/workdog-config/utils/check-identities.js";
import type {
    IdentifiedEntry,
    IdentifiedItem,
    IdentityPartition,
} from "@quantgebra/workdog-config/utils/check-identities.js";
import { ConfigError } from "@quantgebra/workdog-config/utils/config-error.js";
import { ConfigSources } from "@quantgebra/workdog-config/loading/config-sources.js";
import * as entityReadmeModule from "@quantgebra/workdog-config/loading/entity-readme.js";
import type { EntityReadme } from "@quantgebra/workdog-config/loading/entity-readme.js";
import * as inspectBrokenFileModule from "@quantgebra/workdog-config/utils/inspect-broken-file.js";
import type { BrokenFileSummary } from "@quantgebra/workdog-config/utils/inspect-broken-file.js";
import * as readJsonFileModule from "@quantgebra/workdog-config/utils/read-json-file.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";
import type { TargetRegistry } from "@quantgebra/workdog-config/targets/target-registry.js";
import { Environment, EnvironmentJsonSchema } from "./Environment.js";
import type { EnvironmentJsonType } from "./Environment.js";
import { EnvironmentRegistry } from "./EnvironmentRegistry.js";

// =====================================================================================================================
// an environment file that failed validation or referenced an invalid/missing target, kept so the UI can show it
export type BrokenEnvironment = {
    id: string | null;
    repositoryId: string | null;
    name: string;
    file: string;
    targetNames: string[];
    problem: string;
};

// =====================================================================================================================
// the valid environments alongside any broken environment definitions and their error messages
export type EnvironmentReading = {
    registry: EnvironmentRegistry;
    broken: BrokenEnvironment[];
    problems: string[];
};

// =====================================================================================================================
// reads environment files into a registry. No two environments may share an id or a name, because that would leave
// the environment a request names ambiguous. An environment names the targets in it, and a name that is not among the
// given targets is almost certainly a typo, so it is refused.
export class EnvironmentReader {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads the given environment files into a registry, finding the targets that they list among the given targets
    public async readFiles(
        files: string[],
        targets: TargetRegistry,
        rootOf: (file: string) => string | null = () => null,
    ): Promise<EnvironmentRegistry> {
        const environments: Environment[] = [];
        const entries: IdentifiedEntry[] = [];

        for (const file of files) {
            const json: EnvironmentJsonType = await readJsonFileModule.readJsonFile(
                file,
                EnvironmentJsonSchema,
            );
            const readme: EntityReadme | null = await entityReadmeModule.resolveEntityReadme(
                file,
                "environment",
                json.readme,
                rootOf(file),
            );
            entries.push({
                id: json.id,
                name: json.name,
                source: file,
            });
            environments.push(this.readEnvironment(json, file, targets, readme));
        }

        checkIdentitiesModule.checkIdentities("Environment", entries);

        const result: EnvironmentRegistry = new EnvironmentRegistry(environments, new ConfigSources(entries));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads every valid environment file and isolates any that fail validation, reference broken/missing targets, or
    // collide in id or name
    public async readAvailableFiles(
        files: string[],
        targets: TargetRegistry,
        brokenTargetNames: ReadonlySet<string> = new Set(),
        rootOf: (file: string) => string | null = () => null,
    ): Promise<EnvironmentReading> {
        const candidates: IdentifiedItem<Environment>[] = [];
        const broken: BrokenEnvironment[] = [];
        const problems: string[] = [];

        for (const file of files) {
            try {
                const json: EnvironmentJsonType = await readJsonFileModule.readJsonFile(
                    file,
                    EnvironmentJsonSchema,
                );
                const brokenReferencedTarget: string | undefined = json.targets.find(
                    (targetName) => !targets.hasByName(targetName) && brokenTargetNames.has(targetName),
                );

                if (brokenReferencedTarget !== undefined) {
                    throw new ConfigError(
                        "invalid",
                        `${file}: environment "${json.name}" lists target "${brokenReferencedTarget}", `
                        + "which failed validation.",
                    );
                }

                const readme: EntityReadme | null = await entityReadmeModule.resolveEntityReadme(
                    file,
                    "environment",
                    json.readme,
                    rootOf(file),
                );
                const environment: Environment = this.readEnvironment(json, file, targets, readme);

                candidates.push({
                    item: environment,
                    entry: {
                        id: json.id,
                        name: json.name,
                        source: file,
                    },
                });
            }
            catch (error) {
                const rawProblem: string = error instanceof Error ? error.message : String(error);
                const summary: BrokenFileSummary = await inspectBrokenFileModule.inspectBrokenFile(
                    file,
                    "environment",
                );

                problems.push(`environments: ${rawProblem}`);
                broken.push({
                    id: summary.id,
                    repositoryId: null,
                    name: summary.name,
                    file,
                    targetNames: summary.targetNames,
                    problem: inspectBrokenFileModule.describeEntityProblem(file, error),
                });
            }
        }

        const partition: IdentityPartition<Environment> = checkIdentitiesModule.partitionIdentities(
            "Environment",
            candidates,
        );

        for (const conflictProblem of partition.problems) {
            problems.push(`environments: ${conflictProblem}`);
        }

        for (const conflict of partition.conflicts) {
            broken.push({
                id: conflict.item.id,
                repositoryId: null,
                name: conflict.item.name,
                file: conflict.entry.source,
                targetNames: conflict.item.targets.map((target) => target.name),
                problem: conflict.problem,
            });
        }

        broken.sort((left, right) => left.name.localeCompare(right.name));

        const registry: EnvironmentRegistry = new EnvironmentRegistry(
            partition.valid.map((validItem) => validItem.item),
            new ConfigSources(partition.valid.map((validItem) => validItem.entry)),
        );
        const result: EnvironmentReading = {
            registry,
            broken,
            problems,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private readEnvironment(
        json: EnvironmentJsonType,
        file: string,
        targets: TargetRegistry,
        readme: EntityReadme | null,
    ): Environment {
        const members: Target[] = [];

        for (const targetName of new Set(json.targets)) {
            if (!targets.hasByName(targetName)) {
                throw new ConfigError(
                    "missing",
                    `${file}: environment "${json.name}" lists unknown target "${targetName}". `
                    + `Known targets: ${targets.describeNames()}.`,
                );
            }

            members.push(targets.getByName(targetName));
        }

        const result: Environment = new Environment(json.id, json.name, json.variables ?? {}, members, readme);

        return result;
    }
}
