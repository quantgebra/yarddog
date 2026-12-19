import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as z from "zod";

const UUID_REGEXP: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// =====================================================================================================================
// loose schema used only after strict validation failed, to recover whatever display fields a broken JSON file has
const LooseConfigObjectJsonSchema = z.looseObject({
    id: z.unknown().optional(),
    name: z.unknown().optional(),
    type: z.unknown().optional(),
    plugin: z.unknown().optional(),
    workDirectory: z.unknown().optional(),
    tags: z.unknown().optional(),
    targets: z.unknown().optional(),
    steps: z.unknown().optional(),
    stages: z.unknown().optional(),
    pipeline: z.unknown().optional(),
    packages: z.unknown().optional(),
});

type LooseConfigObjectJsonType = z.infer<typeof LooseConfigObjectJsonSchema>;

// =====================================================================================================================
const LoosePackageEntryJsonSchema = z.looseObject({
    name: z.unknown().optional(),
    packageRepository: z.unknown().optional(),
});

// =====================================================================================================================
const LoosePackagesRecordJsonSchema = z.record(z.string(), LoosePackageEntryJsonSchema);

type LoosePackagesRecordJsonType = z.infer<typeof LoosePackagesRecordJsonSchema>;

// =====================================================================================================================
const LooseStagesRecordJsonSchema = z.record(z.string(), z.string());

type LooseStagesRecordJsonType = z.infer<typeof LooseStagesRecordJsonSchema>;

// =====================================================================================================================
// a stage-to-environment pairing recovered from a broken project file
export type BrokenStageSummary = {
    stage: string;
    environmentName: string;
};

// =====================================================================================================================
// best-effort display fields recovered from a configuration file that failed full validation
export type BrokenFileSummary = {
    id: string | null;
    name: string;
    type: string | null;
    plugin: string | null;
    workDirectory: string | null;
    tags: string[];
    targetNames: string[];
    stepCount: number;
    stageCount: number;
    pipelineName: string | null;
    packageDescriptions: string[];
    projectStages: BrokenStageSummary[];
};

// =====================================================================================================================
// reads whatever display metadata can be salvaged from a broken config file without throwing
export async function inspectBrokenFile(filePath: string, kindSuffix: string): Promise<BrokenFileSummary> {
    const fallbackName: string = fallbackNameOf(filePath, kindSuffix);
    let parsedObject: LooseConfigObjectJsonType | null = null;

    try {
        const text: string = await fs.readFile(filePath, "utf8");
        const parsedJson: unknown = JSON.parse(text);
        const safeResult: z.ZodSafeParseResult<LooseConfigObjectJsonType> =
            LooseConfigObjectJsonSchema.safeParse(parsedJson);

        if (safeResult.success) {
            parsedObject = safeResult.data;
        }
    }
    catch {
        parsedObject = null;
    }

    let id: string | null = null;
    let name: string = fallbackName;
    let type: string | null = null;
    let plugin: string | null = null;
    let workDirectory: string | null = null;
    let tags: string[] = [];
    let targetNames: string[] = [];
    let stepCount: number = 0;
    let stageCount: number = 0;
    let pipelineName: string | null = null;
    let packageDescriptions: string[] = [];
    let projectStages: BrokenStageSummary[] = [];

    if (parsedObject !== null) {
        const rawId: string | null = nonEmptyString(parsedObject.id);

        if (rawId !== null && UUID_REGEXP.test(rawId)) {
            id = rawId;
        }

        const rawName: string | null = nonEmptyString(parsedObject.name);

        if (rawName !== null) {
            name = rawName;
        }

        type = nonEmptyString(parsedObject.type);
        plugin = nonEmptyString(parsedObject.plugin);
        workDirectory = nonEmptyString(parsedObject.workDirectory);
        tags = stringElementsOf(parsedObject.tags);
        targetNames = stringElementsOf(parsedObject.targets);
        stepCount = Array.isArray(parsedObject.steps) ? parsedObject.steps.length : 0;
        stageCount = Array.isArray(parsedObject.stages) ? parsedObject.stages.length : 0;
        pipelineName = nonEmptyString(parsedObject.pipeline);
        packageDescriptions = extractPackageDescriptions(parsedObject.packages);
        projectStages = extractProjectStages(parsedObject.stages);
    }

    const result: BrokenFileSummary = {
        id,
        name,
        type,
        plugin,
        workDirectory,
        tags,
        targetNames,
        stepCount,
        stageCount,
        pipelineName,
        packageDescriptions,
        projectStages,
    };

    return result;
}

// =====================================================================================================================
// formats a validation error for a single entity without repeating the full filesystem path prefix
export function describeEntityProblem(filePath: string, error: unknown): string {
    const rawMessage: string = error instanceof Error ? error.message : String(error);
    const invalidPrefix: string = `Invalid ${filePath}: `;
    const directPrefix: string = `${filePath}: `;
    let result: string = rawMessage;

    if (rawMessage.startsWith(invalidPrefix)) {
        result = rawMessage.slice(invalidPrefix.length);
    }
    else if (rawMessage.startsWith(directPrefix)) {
        result = rawMessage.slice(directPrefix.length);
    }

    return result;
}

// =====================================================================================================================
function fallbackNameOf(filePath: string, kindSuffix: string): string {
    const baseName: string = path.basename(filePath);
    const expectedEnding: string = `.${kindSuffix}.json`;
    let result: string = baseName;

    if (baseName.endsWith(expectedEnding) && baseName.length > expectedEnding.length) {
        result = baseName.slice(0, baseName.length - expectedEnding.length);
    }
    else if (baseName.endsWith(".json") && baseName.length > 5) {
        result = baseName.slice(0, baseName.length - 5);
    }

    return result;
}

// =====================================================================================================================
function nonEmptyString(value: unknown): string | null {
    let result: string | null = null;

    if (typeof value === "string" && value.trim() !== "") {
        result = value.trim();
    }

    return result;
}

// =====================================================================================================================
function stringElementsOf(value: unknown): string[] {
    const result: string[] = [];

    if (Array.isArray(value)) {
        for (const item of value) {
            const text: string | null = nonEmptyString(item);

            if (text !== null) {
                result.push(text);
            }
        }
    }

    return result;
}

// =====================================================================================================================
function extractPackageDescriptions(value: unknown): string[] {
    const result: string[] = [];
    const parsedRecord: z.ZodSafeParseResult<LoosePackagesRecordJsonType> =
        LoosePackagesRecordJsonSchema.safeParse(value);

    if (parsedRecord.success) {
        for (const [alias, parsedEntry] of Object.entries(parsedRecord.data)) {
            const pkgName: string = nonEmptyString(parsedEntry.name) ?? alias;
            const repoName: string | null = nonEmptyString(parsedEntry.packageRepository);

            if (repoName !== null) {
                result.push(`${pkgName} (${repoName})`);
            }
            else {
                result.push(pkgName);
            }
        }
    }

    return result;
}

// =====================================================================================================================
function extractProjectStages(value: unknown): BrokenStageSummary[] {
    const result: BrokenStageSummary[] = [];
    const isPlainObject: boolean = typeof value === "object" && value !== null && !Array.isArray(value);

    if (isPlainObject) {
        const parsedRecord: z.ZodSafeParseResult<LooseStagesRecordJsonType> =
            LooseStagesRecordJsonSchema.safeParse(value);

        if (parsedRecord.success) {
            for (const [stage, rawEnv] of Object.entries(parsedRecord.data)) {
                const trimmedStage: string = stage.trim();
                const environmentName: string | null = nonEmptyString(rawEnv);

                if (trimmedStage !== "" && environmentName !== null) {
                    result.push({
                        stage: trimmedStage,
                        environmentName,
                    });
                }
            }
        }
    }

    return result;
}
