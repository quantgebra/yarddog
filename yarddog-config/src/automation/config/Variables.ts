import * as z from "zod";
import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import type { CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";

// =====================================================================================================================
// what a variable of an environment or a target is given as in its file: a literal value, or the name of a secret that
// the server keeps and an administrator enters in its user interface. A secret is never in the configuration.
export const VariableValueJsonSchema = z.union([
    z.string(),
    z.strictObject({
        secret: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "lower case letters, digits and dashes"),
    }),
]);

export type VariableValue = string | { secret: string };

// =====================================================================================================================
// the variables of an environment or a target as the steps get them: every value, and the values among them that are
// secrets, which are never shown in a log
export type ResolvedVariables = {
    values: Record<string, string>;
    secrets: string[];
};

// =====================================================================================================================
// the names of the secrets that the variables ask for, each once, in the order of the variables
export function secretNamesIn(variables: Record<string, VariableValue>): string[] {
    const result: string[] = [];

    for (const value of Object.values(variables)) {
        if (typeof value !== "string" && !result.includes(value.secret)) {
            result.push(value.secret);
        }
    }

    return result;
}

// =====================================================================================================================
// the variables with the secrets they name looked up now, which is when they are used, so that a changed secret is used
// at once. A secret that has not been added is an error that says which variable needs it and where to add it.
// "owner" says whose variables they are, such as "Environment Prod".
export function resolveVariables(
    owner: string,
    variables: Record<string, VariableValue>,
    source: CredentialSource | null,
): ResolvedVariables {
    const result: ResolvedVariables = {
        values: {},
        secrets: [],
    };

    for (const [name, value] of Object.entries(variables)) {
        if (typeof value === "string") {
            result.values[name] = value;
        }
        else {
            const secret: string | null = source?.value(value.secret) ?? null;

            if (secret === null) {
                throw new ConfigError(
                    "missing",
                    `${owner} variable ${name} needs the secret "${value.secret}", which has not been added. `
                    + "An administrator adds it on the Credentials page.",
                );
            }

            result.values[name] = secret;
            result.secrets.push(secret);
        }
    }

    return result;
}

// =====================================================================================================================
// the variables of a target laid over the variables of its environment, so that a target's own value is the one that a
// step on that target sees
export function mergeVariables(environment: ResolvedVariables, target: ResolvedVariables): ResolvedVariables {
    return {
        values: {
            ...environment.values,
            ...target.values,
        },
        secrets: [...environment.secrets, ...target.secrets],
    };
}
