import * as z from "zod";
import type { CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import * as variablesModule from "@quantgebra/yarddog-config/automation/config/Variables.ts";
import { VariablesJsonSchema } from "@quantgebra/yarddog-config/automation/config/Variables.ts";
import type { ResolvedVariables, VariableValue } from "@quantgebra/yarddog-config/automation/config/Variables.ts";

// =====================================================================================================================
// a safe path segment in a target's workDirectory (no whitespace, shell metacharacters, leading dashes, or backslashes)
const WORK_DIRECTORY_SEGMENT_REGEXP: RegExp = /^[A-Za-z0-9._][A-Za-z0-9._+-]{0,127}$/;

// =====================================================================================================================
// whether a target's workDirectory is a safe, non-root POSIX path without backslashes, control characters, shell
// metacharacters, or '.' / '..' traversal segments
export function isSafeWorkDirectory(value: string): boolean {
    const trimmed: string = value.trim();
    const stripped: string = trimmed.replace(/^\/+/, "").replace(/\/+$/, "");
    const isNonEmptyNonRoot: boolean = trimmed !== "" && stripped !== "" && !trimmed.startsWith("//");
    const segments: string[] = stripped.split("/");
    const areSegmentsSafe: boolean = segments.every(
        (segment: string) => segment !== "." && segment !== ".." && WORK_DIRECTORY_SEGMENT_REGEXP.test(segment),
    );
    const result: boolean = isNonEmptyNonRoot && areSegmentsSafe;

    return result;
}

const WorkDirectoryJsonSchema = z.string().trim().min(1).refine(
    isSafeWorkDirectory,
    "a non-root path without backslashes, control characters, or '.' / '..' segments",
);

// =====================================================================================================================
// one target as written in config: its id, its name, its type (ssh) and that type's own configuration, the base folder
// on the machine that every deployment's work folder goes in (a relative path starts where the target logs in),
// optional tags, and optional variables that its steps get on top of those of the environment (literal values, or the
// names of secrets that the server keeps). A target does not say which environments it is in; an environment lists its
// targets.
export const TargetJsonSchema = z.strictObject({
    id: z.uuid(),
    name: z.string().trim().min(1),
    type: z.string().trim().min(1),
    instance: z.record(z.string(), z.unknown()).optional(),
    workDirectory: WorkDirectoryJsonSchema,
    tags: z.array(z.string().trim().min(1)).default([]),
    variables: VariablesJsonSchema.optional(),
});

export type TargetJsonType = z.infer<typeof TargetJsonSchema>;

// =====================================================================================================================
// a machine that commands are run on, as the configuration describes it. A target knows its tags and nothing about
// environments, which list their targets. Tags are compared without regard to case, so they are kept lower-cased,
// without duplicates. It does not run anything: the runtime has an executor for each type of target, which runs
// commands on the targets of that type.
export abstract class Target {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // tags are compared without regard to case, so they are kept lower-cased, without duplicates, in alphabetical order
    public static normalizeTags(tags: readonly string[]): string[] {
        const lowerCased: string[] = tags.map((tag) => tag.trim().toLowerCase());

        return [...new Set(lowerCased)].sort();
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier that never changes, so renaming the target does not lose its history
    public readonly id: string;
    // name that people use, and that environments use to list the target; unique among targets
    public name: string;
    // the kind of target it is, which is how the runtime finds what runs commands on it
    public readonly type: string;
    // base folder on the machine for the work folders of deployments: relative to where the target logs in, unless
    // absolute. Each run works in a folder of its own inside it.
    public readonly workDirectory: string;
    // labels such as "unix" or "db", lower-cased, without duplicates, in alphabetical order
    public readonly tags: readonly string[];
    // variables that steps get on this target, over those of the environment: literal values, or the names of secrets
    // that the server keeps
    public readonly variables: Readonly<Record<string, VariableValue>>;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(targetJson: TargetJsonType) {
        this.id = targetJson.id;
        this.name = targetJson.name;
        this.type = targetJson.type;
        this.workDirectory = targetJson.workDirectory;
        this.tags = Target.normalizeTags(targetJson.tags);
        this.variables = targetJson.variables ?? {};
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the secrets that the variables of the target ask for
    public secretNames(): string[] {
        return variablesModule.secretNamesIn({ ...this.variables });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the variables of the target as the steps get them, with the secrets looked up in the source now
    public resolveVariables(source: CredentialSource | null): ResolvedVariables {
        return variablesModule.resolveVariables(`Target ${this.name}`, { ...this.variables }, source);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public abstract resourceId(): string;
}
