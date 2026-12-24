import * as z from "zod";
import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import type { CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";

// =====================================================================================================================
// a valid POSIX shell variable identifier accepted in environment and target variables blocks
export const VARIABLE_NAME_REGEXP: RegExp = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

// =====================================================================================================================
// shell, dynamic-linker, and YardDog runtime variables that configuration files may not override
const FORBIDDEN_VARIABLE_NAMES: ReadonlySet<string> = new Set([
    "BASH_ENV",
    "CDPATH",
    "DYLD_FRAMEWORK_PATH",
    "DYLD_INSERT_LIBRARIES",
    "DYLD_LIBRARY_PATH",
    "ENV",
    "IFS",
    "LD_AUDIT",
    "LD_LIBRARY_PATH",
    "LD_PRELOAD",
    "PATH",
    "PROMPT_COMMAND",
    "YARDDOG_SCRIPTS_DIR",
    "YARDDOG_TARGET_DIR",
    "YARDDOG_WORK_DIR",
]);

// =====================================================================================================================
// whether a variable name is a safe shell identifier and not a reserved runtime or loader variable
export function isAllowedVariableName(name: string): boolean {
    const isIdentifier: boolean = VARIABLE_NAME_REGEXP.test(name);
    const isForbidden: boolean = FORBIDDEN_VARIABLE_NAMES.has(name);
    const result: boolean = isIdentifier && !isForbidden;

    return result;
}

// =====================================================================================================================
// validates a variable name, throwing a ConfigError when it is not a safe shell identifier or is reserved
export function checkVariableName(owner: string, name: string): string {
    if (!VARIABLE_NAME_REGEXP.test(name)) {
        throw new ConfigError(
            "invalid",
            `${owner} variable "${name}" is not a valid shell variable name (letters, digits and '_', `
            + "starting with a letter or '_').",
        );
    }

    if (FORBIDDEN_VARIABLE_NAMES.has(name)) {
        throw new ConfigError(
            "invalid",
            `${owner} variable "${name}" is reserved and cannot be set in configuration.`,
        );
    }

    return name;
}

// =====================================================================================================================
// the schema of an environment or target variable key
const VariableIdentifierSchema: z.ZodString = z.string().regex(
    VARIABLE_NAME_REGEXP,
    "letters, digits and '_', starting with a letter or '_' (up to 128 characters)",
);
export const VariableNameJsonSchema = VariableIdentifierSchema.refine(
    (name: string) => !FORBIDDEN_VARIABLE_NAMES.has(name),
    "variable name is reserved and cannot be set in configuration",
);

// =====================================================================================================================
// what a variable of an environment or a target is given as in its file: a literal value, or the name of a secret that
// the server keeps and an administrator enters in its user interface. A secret is never in the configuration.
const SecretReferenceJsonSchema = z.strictObject({
    secret: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "lower case letters, digits and dashes"),
});
export const VariableValueJsonSchema = z.union([
    z.string(),
    SecretReferenceJsonSchema,
]);

export type VariableValue = string | { secret: string };

// =====================================================================================================================
// the schema of a variables map in an environment or target JSON file
export const VariablesJsonSchema = z.record(VariableNameJsonSchema, VariableValueJsonSchema);

// =====================================================================================================================
// the variables of an environment or a target as the steps get them: every value, the values among them that are
// secrets (which are never shown in a log), and the variable names whose values came from secrets
export type ResolvedVariables = {
    values: Record<string, string>;
    secrets: string[];
    secretNames?: string[];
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
        secretNames: [],
    };

    for (const [name, value] of Object.entries(variables)) {
        checkVariableName(owner, name);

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
            result.secretNames?.push(name);
        }
    }

    return result;
}

// =====================================================================================================================
// the variables of a target laid over the variables of its environment, so that a target's own value is the one that a
// step on that target sees
export function mergeVariables(environment: ResolvedVariables, target: ResolvedVariables): ResolvedVariables {
    const inheritedSecretNames: string[] = (environment.secretNames ?? []).filter(
        (name: string) => !(name in target.values),
    );
    const mergedSecretNames: string[] = [
        ...inheritedSecretNames,
        ...(target.secretNames ?? []),
    ];
    const result: ResolvedVariables = {
        values: {
            ...environment.values,
            ...target.values,
        },
        secrets: [...environment.secrets, ...target.secrets],
        secretNames: Array.from(new Set(mergedSecretNames)),
    };

    return result;
}
