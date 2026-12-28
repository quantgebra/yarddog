import * as path from "node:path";
import * as url from "node:url";
import * as layerChecker from "./layer-checker.js";
import type { LayerViolation } from "./layer-checker.js";

// =====================================================================================================================
// runs the workspace architectural layer and AGENTS.md structural check from the CLI
export function runLayerCheckCli(workspaceRootDirectory: string): number {
    let result: number = 0;
    const violations: LayerViolation[] = layerChecker.checkWorkspaceLayers(workspaceRootDirectory);
    const hasViolations: boolean = violations.length > 0;

    if (hasViolations) {
        for (const violation of violations) {
            process.stderr.write(
                `${violation.filePath} [${violation.ruleName}]: ${violation.message}\n`,
            );
        }
        process.stderr.write(`Layer check failed with ${String(violations.length)} violation(s).\n`);
        result = 1;
    }
    else {
        process.stdout.write("Layer check passed (0 violations).\n");
    }

    return result;
}

const currentFilePath: string = url.fileURLToPath(import.meta.url);
const toolsDirectory: string = path.dirname(currentFilePath);
const workspaceRootDirectory: string = path.resolve(toolsDirectory, "..");
const exitCode: number = runLayerCheckCli(workspaceRootDirectory);

if (exitCode !== 0) {
    process.exitCode = exitCode;
}
