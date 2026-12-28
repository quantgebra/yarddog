import * as fs from "node:fs";
import type { Dirent } from "node:fs";
import * as path from "node:path";

// =====================================================================================================================
// rule definition for one workspace package's downward layers and allowed workspace dependencies
export type PackageLayerRule = {
    packageDirectoryName: string;
    packageName: string;
    layers: string[];
    allowedWorkspaceDependencies: string[];
    allowedSameLayerFeaturePairs: string[];
    doesEncodePluginDiscoveryPaths: boolean;
};

// =====================================================================================================================
// single violation discovered while scanning workspace source and test files
export type LayerViolation = {
    filePath: string;
    ruleName: string;
    message: string;
};

// =====================================================================================================================
// parsed location of a TypeScript file inside a package's src directory
type SourceLocation = {
    packageName: string;
    layerName: string | null;
    layerIndex: number;
    featureName: string | null;
};

// =====================================================================================================================
// static import or re-export specifier extracted from a TypeScript file
type ExtractedSpecifier = {
    specifier: string;
    isReExport: boolean;
};

const STATIC_IMPORT_REGEXP: RegExp = /(?:^|\n)\s*import\s+(?:type\s+)?(?:[^"'\n]+?\s+from\s+)?["']([^"']+)["']/g;
const RE_EXPORT_REGEXP: RegExp = /(?:^|\n)\s*export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+["']([^"']+)["']/g;
const EXPORT_DEFAULT_REGEXP: RegExp = /(?:^|\n)\s*export\s+default\b/;
const INLINE_IMPORT_TYPE_REGEXP: RegExp = /\bimport\s*\(\s*["'][^"']+["']\s*\)/;

// =====================================================================================================================
// canonical downward layer hierarchy and dependency DAG across all 6 YardDog workspace packages
export const PACKAGE_LAYER_RULES: PackageLayerRule[] = [
    {
        packageDirectoryName: "yarddog-config",
        packageName: "@quantgebra/yarddog-config",
        layers: [
            "loading",
            "packages",
            "environments",
            "pipelines",
            "projects",
        ],
        allowedWorkspaceDependencies: [],
        allowedSameLayerFeaturePairs: [],
        doesEncodePluginDiscoveryPaths: false,
    },
    {
        packageDirectoryName: "yarddog-plugins",
        packageName: "@quantgebra/yarddog-plugins",
        layers: [
            "quantgebra",
        ],
        allowedWorkspaceDependencies: [
            "@quantgebra/yarddog-config",
        ],
        allowedSameLayerFeaturePairs: [
            "quantgebra:step->package-repository",
        ],
        doesEncodePluginDiscoveryPaths: true,
    },
    {
        packageDirectoryName: "yarddog-config-tool",
        packageName: "@quantgebra/yarddog-config-tool",
        layers: [
            "utils",
            "commands",
        ],
        allowedWorkspaceDependencies: [
            "@quantgebra/yarddog-config",
            "@quantgebra/yarddog-plugins",
        ],
        allowedSameLayerFeaturePairs: [],
        doesEncodePluginDiscoveryPaths: false,
    },
    {
        packageDirectoryName: "yarddog-runtime",
        packageName: "@quantgebra/yarddog-runtime",
        layers: [
            "utils",
            "authorization",
            "records",
            "deploy",
        ],
        allowedWorkspaceDependencies: [
            "@quantgebra/yarddog-config",
        ],
        allowedSameLayerFeaturePairs: [],
        doesEncodePluginDiscoveryPaths: false,
    },
    {
        packageDirectoryName: "yarddog-skills",
        packageName: "@quantgebra/yarddog-skills",
        layers: [
            "catalog",
        ],
        allowedWorkspaceDependencies: [],
        allowedSameLayerFeaturePairs: [],
        doesEncodePluginDiscoveryPaths: false,
    },
    {
        packageDirectoryName: "yarddog-server",
        packageName: "@quantgebra/yarddog-server",
        layers: [
            "permissions",
            "credentials",
            "ssh",
            "configuration",
            "workers",
            "server",
            "api",
            "mcp",
            "ui",
            "pages",
            "http",
        ],
        allowedWorkspaceDependencies: [
            "@quantgebra/yarddog-config",
            "@quantgebra/yarddog-runtime",
            "@quantgebra/yarddog-skills",
        ],
        allowedSameLayerFeaturePairs: [],
        doesEncodePluginDiscoveryPaths: false,
    },
];

// =====================================================================================================================
// checks every workspace package and tools folder for layer, DAG, barrel, default-export, and single-file subfolder rules
export function checkWorkspaceLayers(
    workspaceRootDirectory: string,
    rules: PackageLayerRule[] = PACKAGE_LAYER_RULES,
): LayerViolation[] {
    const result: LayerViolation[] = [];
    const ruleByPackageName: Map<string, PackageLayerRule> = buildRuleByPackageName(rules);

    for (const rule of rules) {
        const packageDirectory: string = path.join(workspaceRootDirectory, rule.packageDirectoryName);
        const packageViolations: LayerViolation[] = checkSinglePackage(
            workspaceRootDirectory,
            packageDirectory,
            rule,
            ruleByPackageName,
        );
        result.push(...packageViolations);
    }

    const toolsDirectory: string = path.join(workspaceRootDirectory, "tools");
    const doesToolsExist: boolean = fs.existsSync(toolsDirectory);

    if (doesToolsExist) {
        const toolFiles: string[] = listTypeScriptFiles(toolsDirectory);

        for (const toolFile of toolFiles) {
            const relativeFilePath: string = toRelativePosixPath(workspaceRootDirectory, toolFile);
            const fileViolations: LayerViolation[] = checkCommonFileRules(toolFile, relativeFilePath);
            result.push(...fileViolations);
        }
    }

    return result;
}

// =====================================================================================================================
// builds a lookup map from full package name to its layer rule
function buildRuleByPackageName(rules: PackageLayerRule[]): Map<string, PackageLayerRule> {
    const result: Map<string, PackageLayerRule> = new Map();

    for (const rule of rules) {
        result.set(rule.packageName, rule);
    }

    return result;
}

// =====================================================================================================================
// validates src and tests directories for one workspace package
function checkSinglePackage(
    workspaceRootDirectory: string,
    packageDirectory: string,
    rule: PackageLayerRule,
    ruleByPackageName: Map<string, PackageLayerRule>,
): LayerViolation[] {
    const result: LayerViolation[] = [];
    const srcDirectory: string = path.join(packageDirectory, "src");
    const testsDirectory: string = path.join(packageDirectory, "tests");
    const doesSrcExist: boolean = fs.existsSync(srcDirectory);

    if (doesSrcExist) {
        const srcFiles: string[] = listTypeScriptFiles(srcDirectory);

        for (const srcFile of srcFiles) {
            const fileViolations: LayerViolation[] = checkPackageSourceFile(
                workspaceRootDirectory,
                srcDirectory,
                srcFile,
                rule,
                ruleByPackageName,
            );
            result.push(...fileViolations);
        }

        if (!rule.doesEncodePluginDiscoveryPaths) {
            const subfolderViolations: LayerViolation[] = checkLayerFeatureSubfolders(
                workspaceRootDirectory,
                srcDirectory,
                rule,
            );
            result.push(...subfolderViolations);
        }
    }

    const doesTestsExist: boolean = fs.existsSync(testsDirectory);

    if (doesTestsExist) {
        const testFiles: string[] = listTypeScriptFiles(testsDirectory);

        for (const testFile of testFiles) {
            const relativeFilePath: string = toRelativePosixPath(workspaceRootDirectory, testFile);
            const commonViolations: LayerViolation[] = checkCommonFileRules(testFile, relativeFilePath);
            result.push(...commonViolations);
        }
    }

    return result;
}

// =====================================================================================================================
// recursively collects all .ts files under a directory sorted deterministically
function listTypeScriptFiles(directoryPath: string): string[] {
    const result: string[] = [];
    const entries: Dirent[] = fs.readdirSync(directoryPath, { withFileTypes: true });
    const sortedEntries: Dirent[] = [...entries].sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of sortedEntries) {
        const fullPath: string = path.join(directoryPath, entry.name);

        if (entry.isDirectory()) {
            const childFiles: string[] = listTypeScriptFiles(fullPath);
            result.push(...childFiles);
        }
        else if (entry.isFile()) {
            const isTypeScriptFile: boolean = entry.name.endsWith(".ts");

            if (isTypeScriptFile) {
                result.push(fullPath);
            }
        }
    }

    return result;
}

// =====================================================================================================================
// enforces Rule 57: feature subfolders inside a declared layer must contain at least two cohesive .ts files
function checkLayerFeatureSubfolders(
    workspaceRootDirectory: string,
    srcDirectory: string,
    rule: PackageLayerRule,
): LayerViolation[] {
    const result: LayerViolation[] = [];

    for (const layerName of rule.layers) {
        const layerDirectory: string = path.join(srcDirectory, layerName);
        const doesLayerExist: boolean = fs.existsSync(layerDirectory);

        if (doesLayerExist) {
            const nestedViolations: LayerViolation[] = checkSubfoldersRecursive(
                workspaceRootDirectory,
                layerDirectory,
            );
            result.push(...nestedViolations);
        }
    }

    return result;
}

// =====================================================================================================================
// inspects every subdirectory below a declared layer folder to ensure none wraps a single .ts file
function checkSubfoldersRecursive(
    workspaceRootDirectory: string,
    parentDirectory: string,
): LayerViolation[] {
    const result: LayerViolation[] = [];
    const entries: Dirent[] = fs.readdirSync(parentDirectory, { withFileTypes: true });
    const sortedEntries: Dirent[] = [...entries].sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of sortedEntries) {
        if (entry.isDirectory()) {
            const childDirectory: string = path.join(parentDirectory, entry.name);
            const tsFilesInSubtree: string[] = listTypeScriptFiles(childDirectory);
            const hasFewerThanTwoFiles: boolean = tsFilesInSubtree.length < 2;

            if (hasFewerThanTwoFiles) {
                result.push({
                    filePath: toRelativePosixPath(workspaceRootDirectory, childDirectory),
                    ruleName: "rule-57-no-single-file-subfolder",
                    message: `feature subfolder "${entry.name}" holds ${String(tsFilesInSubtree.length)} .ts file(s); `
                        + "keep modules flat inside their layer unless a feature spans 2+ files",
                });
            }
            else {
                const deeperViolations: LayerViolation[] = checkSubfoldersRecursive(
                    workspaceRootDirectory,
                    childDirectory,
                );
                result.push(...deeperViolations);
            }
        }
    }

    return result;
}

// =====================================================================================================================
// checks one file under a package's src directory against common rules, package DAG, and intra-package layering
function checkPackageSourceFile(
    workspaceRootDirectory: string,
    srcDirectory: string,
    filePath: string,
    rule: PackageLayerRule,
    ruleByPackageName: Map<string, PackageLayerRule>,
): LayerViolation[] {
    const result: LayerViolation[] = [];
    const relativeFilePath: string = toRelativePosixPath(workspaceRootDirectory, filePath);
    const commonViolations: LayerViolation[] = checkCommonFileRules(filePath, relativeFilePath);
    result.push(...commonViolations);

    const sourceLocation: SourceLocation | null = parseSourceLocation(srcDirectory, filePath, rule);

    if (sourceLocation === null) {
        result.push({
            filePath: relativeFilePath,
            ruleName: "rule-29-unknown-layer",
            message: `source file sits under an undeclared layer folder; allowed layers: ${rule.layers.join(", ")}`,
        });
    }
    else {
        const rawText: string = fs.readFileSync(filePath, "utf8");
        const strippedText: string = stripCommentsAndStringsForKeywordScan(rawText);
        const specifiers: ExtractedSpecifier[] = extractSpecifiers(rawText, strippedText);

        for (const extracted of specifiers) {
            const importViolations: LayerViolation[] = checkImportSpecifier(
                srcDirectory,
                filePath,
                relativeFilePath,
                sourceLocation,
                extracted.specifier,
                rule,
                ruleByPackageName,
            );
            result.push(...importViolations);
        }
    }

    return result;
}

// =====================================================================================================================
// enforces no barrel files (rule 3), no export default (rule 2), and no inline import types (rule 30)
function checkCommonFileRules(filePath: string, relativeFilePath: string): LayerViolation[] {
    const result: LayerViolation[] = [];
    const baseName: string = path.basename(filePath);
    const isIndexFile: boolean = baseName === "index.ts";

    if (isIndexFile) {
        result.push({
            filePath: relativeFilePath,
            ruleName: "rule-03-no-barrel-files",
            message: "index.ts barrel files are forbidden; import directly from the declaring file",
        });
    }

    const rawText: string = fs.readFileSync(filePath, "utf8");
    const strippedText: string = stripCommentsAndStringsForKeywordScan(rawText);
    const hasExportDefault: boolean = EXPORT_DEFAULT_REGEXP.test(strippedText);

    if (hasExportDefault) {
        result.push({
            filePath: relativeFilePath,
            ruleName: "rule-02-no-export-default",
            message: "export default is forbidden; use named exports only",
        });
    }

    const hasInlineImportType: boolean = INLINE_IMPORT_TYPE_REGEXP.test(strippedText);

    if (hasInlineImportType) {
        result.push({
            filePath: relativeFilePath,
            ruleName: "rule-30-no-inline-import-types",
            message: "inline import(\"...\") type annotations are forbidden; declare imports at top of file",
        });
    }

    const specifiers: ExtractedSpecifier[] = extractSpecifiers(rawText, strippedText);

    for (const extracted of specifiers) {
        if (extracted.isReExport) {
            result.push({
                filePath: relativeFilePath,
                ruleName: "rule-03-no-barrel-reexports",
                message: `re-exporting from "${extracted.specifier}" is forbidden; import from declaring file`,
            });
        }
    }

    return result;
}

// =====================================================================================================================
// determines the layer and feature of a file inside src/ (root assembly files get layerIndex = Number.MAX_SAFE_INTEGER)
function parseSourceLocation(
    srcDirectory: string,
    filePath: string,
    rule: PackageLayerRule,
): SourceLocation | null {
    let result: SourceLocation | null = null;
    const relativeToSrc: string = toRelativePosixPath(srcDirectory, filePath);
    const segments: string[] = relativeToSrc.split("/");
    const isRootFile: boolean = segments.length === 1;

    if (isRootFile) {
        result = {
            packageName: rule.packageName,
            layerName: null,
            layerIndex: Number.MAX_SAFE_INTEGER,
            featureName: null,
        };
    }
    else {
        const candidateLayerName: string | undefined = segments[0];

        if (candidateLayerName !== undefined) {
            const layerIndex: number = rule.layers.indexOf(candidateLayerName);
            const isDeclaredLayer: boolean = layerIndex >= 0;

            if (isDeclaredLayer) {
                const secondSegment: string | undefined = segments[1];
                const hasAtLeastThreeSegments: boolean = segments.length >= 3;
                const hasSecondSegment: boolean = secondSegment !== undefined;
                const hasFeatureSubfolder: boolean = hasAtLeastThreeSegments && hasSecondSegment;
                const featureName: string | null = hasFeatureSubfolder ? (secondSegment ?? null) : null;
                result = {
                    packageName: rule.packageName,
                    layerName: candidateLayerName,
                    layerIndex,
                    featureName,
                };
            }
        }
    }

    return result;
}

// =====================================================================================================================
// strips line comments and block comments while preserving line structure so regex checks avoid comment false positives
function stripCommentsAndStringsForKeywordScan(sourceText: string): string {
    const withoutBlockComments: string = sourceText.replace(/\/\*[\s\S]*?\*\//g, "");
    const result: string = withoutBlockComments.replace(/^\s*\/\/.*$/gm, "");

    return result;
}

// =====================================================================================================================
// extracts all static import and re-export module specifiers from a TypeScript file
function extractSpecifiers(rawText: string, strippedText: string): ExtractedSpecifier[] {
    const result: ExtractedSpecifier[] = [];
    const hasStrippedText: boolean = strippedText.length > 0;
    const textToScan: string = hasStrippedText ? strippedText : rawText;
    const importMatches: RegExpMatchArray[] = Array.from(textToScan.matchAll(STATIC_IMPORT_REGEXP));

    for (const match of importMatches) {
        const captured: string | undefined = match[1];

        if (captured !== undefined) {
            result.push({
                specifier: captured,
                isReExport: false,
            });
        }
    }

    const reExportMatches: RegExpMatchArray[] = Array.from(textToScan.matchAll(RE_EXPORT_REGEXP));

    for (const match of reExportMatches) {
        const captured: string | undefined = match[1];

        if (captured !== undefined) {
            result.push({
                specifier: captured,
                isReExport: true,
            });
        }
    }

    return result;
}

// =====================================================================================================================
// validates a single module specifier against cross-package DAG rules and intra-package downward layer rules
function checkImportSpecifier(
    srcDirectory: string,
    importerFilePath: string,
    relativeFilePath: string,
    importerLocation: SourceLocation,
    specifier: string,
    rule: PackageLayerRule,
    ruleByPackageName: Map<string, PackageLayerRule>,
): LayerViolation[] {
    const result: LayerViolation[] = [];
    const isRelativeSpecifier: boolean = specifier.startsWith(".");

    if (isRelativeSpecifier) {
        const relativeViolations: LayerViolation[] = checkRelativeImport(
            srcDirectory,
            importerFilePath,
            relativeFilePath,
            importerLocation,
            specifier,
            rule,
        );
        result.push(...relativeViolations);
    }
    else if (specifier.startsWith("@quantgebra/")) {
        const packageViolations: LayerViolation[] = checkWorkspacePackageImport(
            relativeFilePath,
            specifier,
            rule,
            ruleByPackageName,
        );
        result.push(...packageViolations);
    }

    return result;
}

// =====================================================================================================================
// validates a relative import inside src/ against root-isolation, downward-layer, and lateral-feature rules
function checkRelativeImport(
    srcDirectory: string,
    importerFilePath: string,
    relativeFilePath: string,
    importerLocation: SourceLocation,
    specifier: string,
    rule: PackageLayerRule,
): LayerViolation[] {
    const result: LayerViolation[] = [];
    const resolvedTargetFilePath: string = resolveTypeScriptTargetPath(importerFilePath, specifier);
    const relativeToSrc: string = toRelativePosixPath(srcDirectory, resolvedTargetFilePath);
    const doesEscapeSrc: boolean = relativeToSrc.startsWith("..");

    if (doesEscapeSrc) {
        result.push({
            filePath: relativeFilePath,
            ruleName: "rule-29-cross-package-relative-import",
            message: `relative import "${specifier}" escapes package src/; import workspace packages by name`,
        });
    }
    else {
        const targetLocation: SourceLocation | null = parseSourceLocation(srcDirectory, resolvedTargetFilePath, rule);

        if (targetLocation !== null) {
            const isTargetRootFile: boolean = targetLocation.layerName === null;
            const isImporterInLayer: boolean = importerLocation.layerName !== null;

            if (isTargetRootFile) {
                if (isImporterInLayer) {
                    result.push({
                        filePath: relativeFilePath,
                        ruleName: "rule-29-no-importing-root-entry",
                        message: `layer "${String(importerLocation.layerName)}" cannot import root assembly file `
                            + `"${specifier}"`,
                    });
                }
            }
            else if (targetLocation.layerIndex > importerLocation.layerIndex) {
                const importerLabel: string = importerLocation.layerName ?? "<root>";
                const targetLabel: string = targetLocation.layerName ?? "<root>";
                result.push({
                    filePath: relativeFilePath,
                    ruleName: "rule-29-upward-layer-import",
                    message: `layer "${importerLabel}" cannot import higher layer "${targetLabel}" (${specifier})`,
                });
            }
            else if (targetLocation.layerIndex === importerLocation.layerIndex) {
                const hasImporterFeature: boolean = importerLocation.featureName !== null;
                const hasTargetFeature: boolean = targetLocation.featureName !== null;
                const hasBothFeatures: boolean = hasImporterFeature && hasTargetFeature;
                const areDifferentFeatures: boolean = importerLocation.featureName !== targetLocation.featureName;

                if (hasBothFeatures && areDifferentFeatures) {
                    const pairKey: string = `${String(importerLocation.layerName)}:`
                        + `${String(importerLocation.featureName)}->${String(targetLocation.featureName)}`;
                    const isAllowedException: boolean = rule.allowedSameLayerFeaturePairs.includes(pairKey);

                    if (!isAllowedException) {
                        result.push({
                            filePath: relativeFilePath,
                            ruleName: "rule-29-lateral-feature-import",
                            message: `lateral feature import "${pairKey}" (${specifier}) is forbidden without a named `
                                + "exception",
                        });
                    }
                }
            }
        }
    }

    return result;
}

// =====================================================================================================================
// checks imports of @quantgebra/* workspace packages against the declared monorepo DAG and subpath requirement
function checkWorkspacePackageImport(
    relativeFilePath: string,
    specifier: string,
    rule: PackageLayerRule,
    ruleByPackageName: Map<string, PackageLayerRule>,
): LayerViolation[] {
    const result: LayerViolation[] = [];
    const segments: string[] = specifier.split("/");
    const firstSegment: string | undefined = segments[0];
    const secondSegment: string | undefined = segments[1];
    const hasFirstSegment: boolean = firstSegment !== undefined;
    const hasSecondSegment: boolean = secondSegment !== undefined;
    const hasScopedName: boolean = hasFirstSegment && hasSecondSegment;

    if (hasScopedName) {
        const targetPackageName: string = `${firstSegment}/${secondSegment}`;
        const isBarePackageImport: boolean = segments.length === 2;

        if (isBarePackageImport) {
            result.push({
                filePath: relativeFilePath,
                ruleName: "rule-03-no-bare-package-barrel",
                message: `import "${specifier}" must name the exact declaring module subpath (no barrel entry)`,
            });
        }

        const isSelfImport: boolean = targetPackageName === rule.packageName;
        const isKnownWorkspacePackage: boolean = ruleByPackageName.has(targetPackageName);
        const isAllowedDependency: boolean = rule.allowedWorkspaceDependencies.includes(targetPackageName);

        if (isSelfImport) {
            result.push({
                filePath: relativeFilePath,
                ruleName: "rule-29-self-package-import",
                message: `source files inside ${rule.packageName} must use relative imports instead of self-package `
                    + "imports",
            });
        }
        else if (isKnownWorkspacePackage) {
            if (!isAllowedDependency) {
                result.push({
                    filePath: relativeFilePath,
                    ruleName: "rule-29-forbidden-package-dependency",
                    message: `${rule.packageName} is not allowed to depend on ${targetPackageName}`,
                });
            }
        }
    }

    return result;
}

// =====================================================================================================================
// maps an ESM .js or extensionless relative import specifier back to the corresponding .ts path
function resolveTypeScriptTargetPath(importerFilePath: string, specifier: string): string {
    const importerDirectory: string = path.dirname(importerFilePath);
    let normalizedSpecifier: string = specifier;
    const doesEndWithJs: boolean = normalizedSpecifier.endsWith(".js");
    const doesEndWithTs: boolean = normalizedSpecifier.endsWith(".ts");

    if (doesEndWithJs) {
        normalizedSpecifier = `${normalizedSpecifier.slice(0, -3)}.ts`;
    }
    else if (!doesEndWithTs) {
        normalizedSpecifier = `${normalizedSpecifier}.ts`;
    }

    const result: string = path.resolve(importerDirectory, normalizedSpecifier);

    return result;
}

// =====================================================================================================================
// formats a path relative to a base directory using forward slashes on all platforms
function toRelativePosixPath(baseDirectory: string, targetPath: string): string {
    const relativePath: string = path.relative(baseDirectory, targetPath);
    const result: string = relativePath.split(path.sep).join("/");

    return result;
}
