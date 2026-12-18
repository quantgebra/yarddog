import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import { ConfigSources } from "@quantgebra/yarddog-config/utils/ConfigSources.ts";
import * as checkIdentitiesModule from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import type { IdentifiedEntry } from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import { Environment, EnvironmentJsonSchema } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { EnvironmentJsonType } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import * as readJsonFileModule from "@quantgebra/yarddog-config/utils/readJsonFile.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetRegistry } from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";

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
    ): Promise<EnvironmentRegistry> {
        const environments: Environment[] = [];
        const entries: IdentifiedEntry[] = [];

        for (const file of files) {
            const json: EnvironmentJsonType = await readJsonFileModule.readJsonFile(
                file,
                EnvironmentJsonSchema,
            );
            entries.push({
                id: json.id,
                name: json.name,
                source: file,
            });
            environments.push(this.readEnvironment(json, file, targets));
        }

        checkIdentitiesModule.checkIdentities("Environment", entries);

        return new EnvironmentRegistry(environments, new ConfigSources(entries));
    }

    // -----------------------------------------------------------------------------------------------------------------
    private readEnvironment(
        json: EnvironmentJsonType,
        file: string,
        targets: TargetRegistry,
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

        return new Environment(json.id, json.name, json.variables ?? {}, members);
    }
}
