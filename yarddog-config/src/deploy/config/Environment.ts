import * as z from "zod";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import * as variablesModule from "@quantgebra/yarddog-config/automation/config/Variables.ts";
import { VariableValueJsonSchema } from "@quantgebra/yarddog-config/automation/config/Variables.ts";
import type { ResolvedVariables, VariableValue } from "@quantgebra/yarddog-config/automation/config/Variables.ts";

// =====================================================================================================================
// one environment file: its id, its name, its variables, and the names of the targets in it. Where an environment comes
// in the path of a release is not told here but by the pipelines that include it.
export const EnvironmentJsonSchema = z.strictObject({
    id: z.uuid(),
    name: z.string().trim().min(1),
    variables: z.record(z.string(), VariableValueJsonSchema).optional(),
    targets: z.array(z.string().trim().min(1)).default([]),
});

export type EnvironmentJsonType = z.infer<typeof EnvironmentJsonSchema>;

// =====================================================================================================================
// a place projects are deployed to, such as dev or prod, with the variables it gives every step and the targets in it
export class Environment {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // short identifier used to select the environment
    public id: string;
    // the id of the config repository whose files the environment was read from, null when it is not known
    public repositoryId: string | null = null;
    // human-readable name
    public name: string;
    // variables passed to every step: literal values, or the names of secrets that the server keeps
    public variables: Record<string, VariableValue>;
    // the targets in the environment, found by name when the environment was read; a target does not know which
    // environments it is in
    public readonly targets: readonly Target[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        id: string,
        name: string,
        variables: Record<string, VariableValue>,
        targets: readonly Target[],
    ) {
        this.id = id;
        this.name = name;
        this.variables = variables;
        this.targets = targets;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the secrets that the variables ask for
    public secretNames(): string[] {
        return variablesModule.secretNamesIn(this.variables);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the variables as the steps get them, with the secrets that they name looked up in the source now. A secret that
    // has not been added is an error that says so.
    public deploymentVariables(source: CredentialSource | null): ResolvedVariables {
        return variablesModule.resolveVariables(`Environment ${this.name}`, this.variables, source);
    }
}
